//! What fields do by themselves: formats, limits and calculations. Files keep them as calls of a fixed set
//! of script functions (and a simplified notation for formulas), read and written here as settings; any
//! other script is kept as it is (kind `custom`) and run by [`crate::scripts`].

use crate::obj::{decode_text, fmt_num, name, text, Dict, Model, Obj};
use serde_json::{json, Value};

/// The script under one of a field's triggers (`F` format, `V` validate, `C` calculate, `K` keystroke).
pub(crate) fn script(m: &Model, d: &Dict, key: &str) -> Option<String> {
    let a = d.get("AA").and_then(|o| m.rdict(o))?.get(key).and_then(|o| m.rdict(o))?;
    if !a.is_type("S", "JavaScript") {
        return None;
    }
    match m.resolve(a.get("JS")?) {
        Obj::Str(s) => Some(decode_text(s)),
        o @ Obj::Stream(_) => crate::cstream::decoded(o).map(|b| decode_text(&b)),
        _ => None,
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Arg {
    Num(f64),
    Str(String),
    Bool(bool),
    List(Vec<String>),
}

impl Arg {
    fn num(&self) -> f64 {
        match self {
            Arg::Num(n) => *n,
            Arg::Bool(b) => f64::from(u8::from(*b)),
            Arg::Str(s) => s.trim().parse().unwrap_or(0.0),
            Arg::List(_) => 0.0,
        }
    }
    fn truth(&self) -> bool {
        match self {
            Arg::Bool(b) => *b,
            a => a.num() != 0.0,
        }
    }
    fn str(&self) -> String {
        match self {
            Arg::Str(s) => s.clone(),
            Arg::Num(n) => fmt_num(*n),
            _ => String::new(),
        }
    }
}

/// The plain arguments of a call of `func` in a script; `None` when it is not there or has others.
fn call_args(js: &str, func: &str) -> Option<Vec<Arg>> {
    let at = js.find(func)? + func.len();
    let c: Vec<char> = js[at..].trim_start().chars().collect();
    if c.first() != Some(&'(') {
        return None;
    }
    let mut i = 1;
    let mut out = Vec::new();
    let mut list: Option<Vec<String>> = None;
    while i < c.len() {
        match c[i] {
            ')' if list.is_none() => return Some(out),
            ')' | ']' => {
                out.push(Arg::List(list.take()?));
                i += 1;
            }
            '[' => {
                list = Some(Vec::new());
                i += 1;
            }
            q @ ('"' | '\'') => {
                let mut s = String::new();
                i += 1;
                while i < c.len() && c[i] != q {
                    if c[i] == '\\' && i + 1 < c.len() {
                        i += 1;
                        if c[i] == 'u' && i + 4 < c.len() {
                            let h: String = c[i + 1..i + 5].iter().collect();
                            s.extend(u32::from_str_radix(&h, 16).ok().and_then(char::from_u32));
                            i += 5;
                            continue;
                        }
                        s.push(match c[i] {
                            'n' => '\n',
                            't' => '\t',
                            x => x,
                        });
                    } else {
                        s.push(c[i]);
                    }
                    i += 1;
                }
                i += 1;
                match &mut list {
                    Some(l) => l.push(s),
                    None => out.push(Arg::Str(s)),
                }
            }
            x if x.is_whitespace() || x == ',' || x == ';' => i += 1,
            _ => {
                let s = i;
                while i < c.len() && (c[i].is_alphanumeric() || matches!(c[i], '.' | '-' | '+' | '_')) {
                    i += 1;
                }
                if i == s {
                    return None;
                }
                let w: String = c[s..i].iter().collect();
                match w.as_str() {
                    "true" => out.push(Arg::Bool(true)),
                    "false" => out.push(Arg::Bool(false)),
                    "new" => {}
                    "Array" => {
                        list = Some(Vec::new());
                        while i < c.len() && c[i] != '(' {
                            i += 1;
                        }
                        i += 1;
                    }
                    w => out.push(Arg::Num(w.parse().ok()?)),
                }
            }
        }
    }
    None
}

fn quoted(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' | '\\' => {
                o.push('\\');
                o.push(c);
            }
            '\n' => o += "\\n",
            c if (c as u32) > 126 => {
                let mut b = [0; 2];
                for u in c.encode_utf16(&mut b) {
                    o += &format!("\\u{u:04x}");
                }
            }
            c => o.push(c),
        }
    }
    o + "\""
}

const OPS: [(&str, &str); 5] = [("sum", "SUM"), ("product", "PRD"), ("average", "AVG"), ("minimum", "MIN"), ("maximum", "MAX")];

/// A field's `format`, `validate` and `calculate` as JSON; scripts of their own are kind `custom` with the
/// script (`format` has `format` and `keystroke`).
pub fn read(m: &Model, d: &Dict) -> Value {
    let mut v = json!({});
    if let Some(js) = script(m, d, "F").or_else(|| script(m, d, "K").map(|_| String::new())) {
        let num = |a: &[Arg], i: usize| a.get(i).map_or(0.0, |x| x.num()) as i64;
        let first = |a: &[Arg]| a.first().map(|x| x.str()).unwrap_or_default();
        if let Some(a) = call_args(&js, "AFNumber_Format") {
            v["format"] = json!({ "kind": "number", "decimals": num(&a, 0), "separators": num(&a, 1), "negative": num(&a, 2), "currency": a.get(4).map(|x| x.str()).unwrap_or_default(), "before": a.get(5).is_none_or(|x| x.truth()) });
        } else if let Some(a) = call_args(&js, "AFPercent_Format") {
            v["format"] = json!({ "kind": "percent", "decimals": num(&a, 0), "separators": num(&a, 1) });
        } else if let Some(a) = call_args(&js, "AFDate_FormatEx") {
            v["format"] = json!({ "kind": "date", "pattern": first(&a) });
        } else if let Some(a) = call_args(&js, "AFDate_Format") {
            const OLD: [&str; 14] = [
                "m/d", "m/d/yy", "mm/dd/yy", "mm/yy", "d-mmm", "d-mmm-yy", "dd-mmm-yy", "yy-mm-dd", "mmm-yy", "mmmm-yy", "mmm d, yyyy", "mmmm d, yyyy", "m/d/yy h:MM tt", "m/d/yy HH:MM",
            ];
            v["format"] = json!({ "kind": "date", "pattern": OLD.get(num(&a, 0) as usize).unwrap_or(&"yyyy-mm-dd") });
        } else if let Some(a) = call_args(&js, "AFTime_FormatEx") {
            v["format"] = json!({ "kind": "time", "pattern": first(&a) });
        } else if let Some(a) = call_args(&js, "AFTime_Format") {
            const OLD: [&str; 4] = ["HH:MM", "h:MM tt", "HH:MM:ss", "h:MM:ss tt"];
            v["format"] = json!({ "kind": "time", "pattern": OLD.get(num(&a, 0) as usize).unwrap_or(&"HH:MM") });
        } else if let Some(a) = call_args(&js, "AFSpecial_Format") {
            v["format"] = json!({ "kind": "special", "which": SPECIAL.get(num(&a, 0) as usize).unwrap_or(&"zip") });
        } else {
            v["format"] = json!({ "kind": "custom", "format": js, "keystroke": script(m, d, "K").unwrap_or_default() });
        }
    }
    if let Some(js) = script(m, d, "V") {
        match call_args(&js, "AFRange_Validate") {
            Some(a) if a.len() >= 4 => {
                v["validate"] = json!({ "min": a[0].truth().then(|| a[1].num()), "max": a[2].truth().then(|| a[3].num()) });
            }
            _ => v["validate"] = json!({ "kind": "custom", "script": js }),
        }
    }
    if let Some(js) = script(m, d, "C") {
        if let Some(a) = call_args(&js, "AFSimple_Calculate").filter(|a| a.len() >= 2) {
            let kind = OPS.iter().find(|o| o.1 == a[0].str()).map_or("sum", |o| o.0);
            let fields = match &a[1] {
                Arg::List(l) => l.clone(),
                x => x.str().split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
            };
            v["calculate"] = json!({ "kind": kind, "fields": fields });
        } else if let Some(f) = js.split_once("BVCALC").and_then(|(_, r)| r.split_once("EVCALC")).map(|x| x.0.trim()) {
            v["calculate"] = json!({ "kind": "formula", "formula": f });
        } else {
            v["calculate"] = json!({ "kind": "custom", "script": js });
        }
    }
    v
}

const SPECIAL: [&str; 4] = ["zip", "zip4", "phone", "ssn"];

/// Writes `format`, `validate` and `calculate` (`null` or kind `none` takes one out) into a field.
pub fn write(m: &mut Model, obj: u32, v: &Value) -> Result<(), String> {
    if !["format", "validate", "calculate"].iter().any(|k| v.get(k).is_some()) {
        return Ok(());
    }
    let Some(d) = m.dict(obj) else { return Ok(()) };
    let mut aa = d.get("AA").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let js = |s: String| Dict::new().with("S", name("JavaScript")).with("JS", text(&s));
    let own = |x: &Value, k: &str| -> Result<String, String> {
        let s = x.get(k).and_then(|s| s.as_str()).unwrap_or("").to_string();
        crate::js::parse::Parser::program(&s).map_err(|e| format!("{k}: {e}"))?;
        Ok(s)
    };
    if let Some(f) = v.get("format") {
        aa.remove("F");
        aa.remove("K");
        if f.get("kind").and_then(|k| k.as_str()) == Some("custom") {
            for (k, key) in [("format", "F"), ("keystroke", "K")] {
                let s = own(f, k)?;
                if !s.trim().is_empty() {
                    aa.set(key, js(s));
                }
            }
        }
        let n = |k: &str, hi: i64| f.get(k).and_then(|x| x.as_i64()).unwrap_or(0).clamp(0, hi);
        let pattern = |def: &str| f.get("pattern").and_then(|p| p.as_str()).filter(|p| !p.is_empty()).unwrap_or(def).to_string();
        let pair = match f.get("kind").and_then(|k| k.as_str()).unwrap_or("none") {
            "number" => Some((
                "AFNumber",
                "",
                format!(
                    "({}, {}, {}, 0, {}, {});",
                    n("decimals", 10),
                    n("separators", 4),
                    n("negative", 3),
                    quoted(f.get("currency").and_then(|c| c.as_str()).unwrap_or("")),
                    f.get("before").and_then(|b| b.as_bool()).unwrap_or(true)
                ),
            )),
            "percent" => Some(("AFPercent", "", format!("({}, {});", n("decimals", 10), n("separators", 4)))),
            "date" => Some(("AFDate", "Ex", format!("({});", quoted(&pattern("yyyy-mm-dd"))))),
            "time" => Some(("AFTime", "Ex", format!("({});", quoted(&pattern("HH:MM"))))),
            "special" => {
                let k = SPECIAL.iter().position(|x| f.get("which").and_then(|w| w.as_str()) == Some(x)).unwrap_or(0);
                Some(("AFSpecial", "", format!("({k});")))
            }
            _ => None,
        };
        if let Some((what, ex, a)) = pair {
            aa.set("F", js(format!("{what}_Format{ex}{a}")));
            aa.set("K", js(format!("{what}_Keystroke{ex}{a}")));
        }
    }
    if let Some(r) = v.get("validate") {
        aa.remove("V");
        let (lo, hi) = (r.get("min").and_then(|x| x.as_f64()), r.get("max").and_then(|x| x.as_f64()));
        if r.get("kind").and_then(|k| k.as_str()) == Some("custom") {
            let s = own(r, "script")?;
            if !s.trim().is_empty() {
                aa.set("V", js(s));
            }
        } else if lo.is_some() || hi.is_some() {
            aa.set("V", js(format!("AFRange_Validate({}, {}, {}, {});", lo.is_some(), fmt_num(lo.unwrap_or(0.0)), hi.is_some(), fmt_num(hi.unwrap_or(0.0)))));
        }
    }
    let mut calc = None;
    if let Some(c) = v.get("calculate") {
        aa.remove("C");
        let kind = c.get("kind").and_then(|k| k.as_str()).unwrap_or("none");
        if kind == "formula" {
            let t = c.get("formula").and_then(|f| f.as_str()).unwrap_or("").trim().replace("EVCALC", "");
            let e = parse(&t)?;
            aa.set("C", js(format!("/** BVCALC {t} EVCALC **/ event.value = {};", e.script())));
        } else if kind == "custom" {
            let s = own(c, "script")?;
            if !s.trim().is_empty() {
                aa.set("C", js(s));
            }
        } else if let Some(op) = OPS.iter().find(|o| o.0 == kind) {
            let fields: Vec<String> = c.get("fields").and_then(|f| f.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).map(quoted).collect()).unwrap_or_default();
            if fields.is_empty() {
                return Err("calculate: no fields".into());
            }
            aa.set("C", js(format!("AFSimple_Calculate(\"{}\", new Array({}));", op.1, fields.join(", "))));
        }
        calc = Some(aa.contains("C"));
    }
    if let Some(d) = m.dict_mut(obj) {
        if aa.0.is_empty() {
            d.remove("AA");
        } else {
            d.set("AA", aa);
        }
    }
    if let Some(on) = calc {
        // The order of calculation: fields are worked out one after the other.
        let af = crate::forms::ensure_acroform(m);
        let mut co = m.dict(af).and_then(|d| m.rarray(d.get("CO"))).cloned().unwrap_or_default();
        co.retain(|o| *o != Obj::Ref(obj));
        if on {
            co.push(Obj::Ref(obj));
        }
        if let Some(d) = m.dict_mut(af) {
            if co.is_empty() {
                d.remove("CO");
            } else {
                d.set("CO", co);
            }
        }
    }
    Ok(())
}

// ───────────────────────── numbers and dates

/// A typed number, with the separators of the format's style.
pub fn number(s: &str, separators: i64) -> Option<f64> {
    let comma = matches!(separators, 2 | 3);
    let neg = s.trim().starts_with('(') && s.trim().ends_with(')');
    let t: String = s
        .chars()
        .filter_map(|c| match c {
            '0'..='9' | '-' => Some(c),
            '.' if !comma => Some('.'),
            ',' if comma => Some('.'),
            _ => None,
        })
        .collect();
    let v: f64 = t.parse().ok()?;
    Some(if neg { -v.abs() } else { v })
}

fn grouped(v: f64, decimals: usize, sep: i64) -> String {
    let s = format!("{:.*}", decimals, v.abs());
    let (int, frac) = s.split_once('.').unwrap_or((&s, ""));
    let (group, point) = match sep {
        1 => ("", "."),
        2 => (".", ","),
        3 => ("", ","),
        4 => ("'", "."),
        _ => (",", "."),
    };
    let mut out = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out += group;
        }
        out.push(c);
    }
    if !frac.is_empty() {
        out += point;
        out += frac;
    }
    out
}

const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/// Pattern letters in runs, and what is between them.
fn pieces(p: &str) -> Vec<(char, usize)> {
    let mut out: Vec<(char, usize)> = Vec::new();
    for c in p.chars() {
        match out.last_mut() {
            Some((l, n)) if *l == c && "dmyhHMst".contains(c) => *n += 1,
            _ => out.push((c, 1)),
        }
    }
    out
}

/// Year, month, day, hour, minute, second read from what was typed for a pattern (or an ISO date).
pub(crate) fn when(s: &str, pattern: &str) -> Option<[i64; 6]> {
    let low = s.to_lowercase();
    let mut vals: Vec<(i64, usize)> = Vec::new();
    for part in low.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()) {
        vals.push((part.get(..part.len().min(14))?.parse().ok()?, part.len()));
    }
    let month = low
        .split(|c: char| !c.is_alphabetic())
        .filter(|w| w.len() >= 3 && w.is_ascii())
        .find_map(|w| MONTHS.iter().position(|m| m.to_lowercase().starts_with(w)))
        .map(|i| i as i64 + 1);
    let mut out = [0, 1, 1, 0, 0, 0];
    // A four-digit number first is a year, whatever the pattern says.
    let iso = vals.first().is_some_and(|v| v.1 == 4) && vals.len() >= 3 && !pattern.starts_with("yyyy");
    let order: Vec<char> = if iso {
        vec!['y', 'm', 'd', 'H', 'M', 's']
    } else {
        // The name of a weekday stands for no number.
        pieces(pattern).iter().filter(|p| !(p.0 == 'd' && p.1 > 2)).map(|p| p.0).filter(|c| "dmyhHMs".contains(*c)).collect()
    };
    // Only digits: cut as the pattern is.
    let run = vals.len() == 1 && order.len() > 1;
    let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
    let (mut at, mut got, mut next) = (0, 0, vals.iter());
    for p in order {
        if let (Some(mo), true) = (month, p == 'm') {
            out[1] = mo;
            got += 1;
            continue;
        }
        let v = if run {
            let n = if p == 'y' && digits.len() >= 8 { 4 } else { 2 };
            let t = digits.get(at..at + n).and_then(|t| t.parse().ok());
            at += n;
            t
        } else {
            next.next().map(|v| v.0)
        };
        let Some(v) = v else { break };
        got += 1;
        let i = match p {
            'y' => 0,
            'm' => 1,
            'd' => 2,
            'h' | 'H' => 3,
            'M' => 4,
            _ => 5,
        };
        out[i] = if i == 0 && v < 100 { v + if v < 50 { 2000 } else { 1900 } } else { v };
    }
    if (low.contains("pm") || low.contains("오후")) && out[3] < 12 {
        out[3] += 12;
    } else if (low.contains("am") || low.contains("오전")) && out[3] == 12 {
        out[3] = 0;
    }
    let leap = out[0] % 4 == 0 && (out[0] % 100 != 0 || out[0] % 400 == 0);
    let last = match out[1] {
        2 => 28 + i64::from(leap),
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    (got > 0 && (1..=12).contains(&out[1]) && (1..=last).contains(&out[2]) && out[3] < 24 && out[4] < 60 && out[5] < 60).then_some(out)
}

fn weekday(y: i64, m: i64, d: i64) -> usize {
    let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    let y = if m < 3 { y - 1 } else { y };
    (y + y / 4 - y / 100 + y / 400 + t[(m - 1) as usize] + d).rem_euclid(7) as usize
}

pub(crate) fn print_date(t: [i64; 6], pattern: &str) -> String {
    let mut s = String::new();
    for (c, n) in pieces(pattern) {
        let (mo, wd) = (MONTHS[(t[1] - 1) as usize], DAYS[weekday(t[0], t[1], t[2])]);
        let two = |v: i64| if n == 1 { v.to_string() } else { format!("{v:02}") };
        s += &match (c, n) {
            ('y', 1 | 2) => format!("{:02}", t[0] % 100),
            ('y', _) => format!("{:04}", t[0]),
            ('m', 1 | 2) => two(t[1]),
            ('m', 3) => mo[..3].to_string(),
            ('m', _) => mo.to_string(),
            ('d', 1 | 2) => two(t[2]),
            ('d', 3) => wd[..3].to_string(),
            ('d', _) => wd.to_string(),
            ('h', _) => two((t[3] + 11) % 12 + 1),
            ('H', _) => two(t[3]),
            ('M', _) => two(t[4]),
            ('s', _) => two(t[5]),
            ('t', _) => (if t[3] < 12 { "am" } else { "pm" }).to_string(),
            (c, n) => std::iter::repeat_n(c, n).collect(),
        };
    }
    s
}

/// The text a field shows for its value.
pub fn shown(behaviour: &Value, value: &str) -> String {
    let f = &behaviour["format"];
    let n = |k: &str| f[k].as_i64().unwrap_or(0);
    let same = || value.to_string();
    if value.trim().is_empty() {
        return same();
    }
    let decimals = n("decimals").clamp(0, 10) as usize;
    match f["kind"].as_str().unwrap_or("") {
        "number" => {
            let Some(v) = plain(value) else { return same() };
            let (s, cur) = (grouped(v, decimals, n("separators")), f["currency"].as_str().unwrap_or(""));
            let s = if f["before"].as_bool().unwrap_or(true) { format!("{cur}{s}") } else { format!("{s}{cur}") };
            match (v < 0.0, n("negative")) {
                (true, 2 | 3) => format!("({s})"),
                (true, _) => format!("-{s}"),
                _ => s,
            }
        }
        "percent" => plain(value).map_or_else(same, |v| format!("{}{}%", if v < 0.0 { "-" } else { "" }, grouped(v * 100.0, decimals, n("separators")))),
        "date" | "time" => {
            let p = f["pattern"].as_str().unwrap_or("");
            when(value, p).map_or_else(same, |t| print_date(t, p))
        }
        "special" => {
            let d: String = value.chars().filter(|c| c.is_ascii_digit()).collect();
            match (f["which"].as_str().unwrap_or(""), d.len()) {
                ("zip4", 9) => format!("{}-{}", &d[..5], &d[5..]),
                ("phone", 10) => format!("({}) {}-{}", &d[..3], &d[3..6], &d[6..]),
                ("phone", 7) => format!("{}-{}", &d[..3], &d[3..]),
                ("ssn", 9) => format!("{}-{}-{}", &d[..3], &d[3..5], &d[5..]),
                _ => same(),
            }
        }
        _ => same(),
    }
}

/// Whether what is being typed can still become a value of the format (keystrokes before the end).
pub fn typing(behaviour: &Value, partial: &str) -> bool {
    let f = &behaviour["format"];
    let comma = matches!(f["separators"].as_i64().unwrap_or(0), 2 | 3);
    let cur = f["currency"].as_str().unwrap_or("");
    match f["kind"].as_str().unwrap_or("") {
        "number" | "percent" => partial.replace(cur, "").chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | ' ' | '(' | ')' | '%' | '\'') || c == if comma { ',' } else { '.' } || c == if comma { '.' } else { ',' }),
        "special" => partial.chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | ' ' | '(' | ')' | '.')),
        _ => true,
    }
}

/// A stored number (with a decimal point, or a comma from other programs).
pub fn plain(s: &str) -> Option<f64> {
    s.trim().replace(',', ".").parse().ok().or_else(|| number(s, 0))
}

/// What was typed, as the field stores it; `Err` names what is wrong: `number`, `date`, `time`, `range`.
pub fn accept(behaviour: &Value, typed: &str) -> Result<String, &'static str> {
    let f = &behaviour["format"];
    let t = typed.trim();
    if t.is_empty() {
        return Ok(String::new());
    }
    let sep = f["separators"].as_i64().unwrap_or(0);
    let value = match f["kind"].as_str().unwrap_or("") {
        "number" => {
            let cur = f["currency"].as_str().unwrap_or("").trim();
            let t = if cur.is_empty() { t.to_string() } else { t.replace(cur, "") };
            if t.chars().any(|c| c.is_alphabetic()) {
                return Err("number");
            }
            fmt_num(number(&t, sep).ok_or("number")?)
        }
        "percent" => {
            if t.chars().any(|c| c.is_alphabetic()) {
                return Err("number");
            }
            let v = number(t, sep).ok_or("number")?;
            fmt_num(if t.contains('%') { v / 100.0 } else { v })
        }
        k @ ("date" | "time") => {
            let p = f["pattern"].as_str().unwrap_or("");
            print_date(when(t, p).ok_or(if k == "date" { "date" } else { "time" })?, p)
        }
        "special" => {
            let d = t.chars().filter(|c| c.is_ascii_digit()).count();
            let ok = match f["which"].as_str().unwrap_or("") {
                "zip" => d == 5,
                "zip4" | "ssn" => d == 9,
                _ => d == 7 || d == 10,
            };
            if !ok {
                return Err("number");
            }
            t.to_string()
        }
        _ => typed.to_string(),
    };
    let r = &behaviour["validate"];
    if r.is_object() && r["kind"] != "custom" {
        let v = plain(&value).ok_or("number")?;
        if r["min"].as_f64().is_some_and(|lo| v < lo) || r["max"].as_f64().is_some_and(|hi| v > hi) {
            return Err("range");
        }
    }
    Ok(value)
}

// ───────────────────────── formulas

enum Expr {
    Num(f64),
    Field(String),
    Neg(Box<Expr>),
    Bin(char, Box<Expr>, Box<Expr>),
}

impl Expr {
    fn eval(&self, get: &dyn Fn(&str) -> f64) -> f64 {
        match self {
            Expr::Num(n) => *n,
            Expr::Field(f) => get(f),
            Expr::Neg(e) => -e.eval(get),
            Expr::Bin(o, a, b) => {
                let (a, b) = (a.eval(get), b.eval(get));
                match o {
                    '+' => a + b,
                    '-' => a - b,
                    '*' => a * b,
                    _ if b == 0.0 => 0.0,
                    _ => a / b,
                }
            }
        }
    }
    fn script(&self) -> String {
        match self {
            Expr::Num(n) => fmt_num(*n),
            Expr::Field(f) => format!("AFMakeNumber(getField({}).value)", quoted(f)),
            Expr::Neg(e) => format!("-({})", e.script()),
            Expr::Bin(o, a, b) => format!("({} {o} {})", a.script(), b.script()),
        }
    }
}

struct Parser {
    c: Vec<char>,
    i: usize,
}

impl Parser {
    fn ws(&mut self) {
        while self.c.get(self.i).is_some_and(|c| c.is_whitespace()) {
            self.i += 1;
        }
    }
    /// Sums (`level` 0) of products (`level` 1) of parts.
    fn bin(&mut self, level: u8, depth: u32) -> Result<Expr, String> {
        if depth > 100 {
            return Err("formula: too deep".into());
        }
        let mut a = if level == 0 { self.bin(1, depth + 1)? } else { self.atom(depth + 1)? };
        loop {
            self.ws();
            let Some(&o) = self.c.get(self.i).filter(|c| if level == 0 { matches!(c, '+' | '-') } else { matches!(c, '*' | '/') }) else { return Ok(a) };
            self.i += 1;
            let b = if level == 0 { self.bin(1, depth + 1)? } else { self.atom(depth + 1)? };
            a = Expr::Bin(o, Box::new(a), Box::new(b));
        }
    }
    fn atom(&mut self, depth: u32) -> Result<Expr, String> {
        self.ws();
        let Some(&c) = self.c.get(self.i) else { return Err("formula: something is missing at the end".into()) };
        match c {
            _ if depth > 100 => Err("formula: too deep".into()),
            '(' => {
                self.i += 1;
                let e = self.bin(0, depth + 1)?;
                self.ws();
                if self.c.get(self.i) != Some(&')') {
                    return Err("formula: a bracket is not closed".into());
                }
                self.i += 1;
                Ok(e)
            }
            '-' => {
                self.i += 1;
                Ok(Expr::Neg(Box::new(self.atom(depth + 1)?)))
            }
            '0'..='9' | '.' => {
                let s = self.i;
                while self.c.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == '.') {
                    self.i += 1;
                }
                let t: String = self.c[s..self.i].iter().collect();
                t.parse().map(Expr::Num).map_err(|_| format!("formula: {t} is no number"))
            }
            c if c.is_alphabetic() || matches!(c, '_' | '\\' | '"') => {
                // A field's name; in quotes, or with a backslash before letters that mean something else.
                let quote = c == '"';
                self.i += usize::from(quote);
                let mut s = String::new();
                while let Some(&c) = self.c.get(self.i) {
                    match c {
                        '"' if quote => {
                            self.i += 1;
                            break;
                        }
                        '\\' => {
                            self.i += 1;
                            s.extend(self.c.get(self.i));
                        }
                        c if quote || c.is_alphanumeric() || matches!(c, '_' | '.') => s.push(c),
                        _ => break,
                    }
                    self.i += 1;
                }
                Ok(Expr::Field(s))
            }
            c => Err(format!("formula: {c} is not expected here")),
        }
    }
}

fn parse(s: &str) -> Result<Expr, String> {
    let mut p = Parser { c: s.chars().collect(), i: 0 };
    let e = p.bin(0, 0)?;
    p.ws();
    match p.c.get(p.i) {
        Some(c) => Err(format!("formula: {c} is not expected here")),
        None => Ok(e),
    }
}

/// The value of a calculation; `get` gives a field's number, `None` when it is empty.
pub fn calculate(c: &Value, get: &dyn Fn(&str) -> Option<f64>) -> Option<String> {
    let kind = c["kind"].as_str()?;
    let v = if kind == "formula" {
        parse(c["formula"].as_str()?).ok()?.eval(&|f| get(f).unwrap_or(0.0))
    } else {
        let v: Vec<f64> = c["fields"].as_array()?.iter().filter_map(|f| get(f.as_str()?)).collect();
        if v.is_empty() {
            return Some(String::new());
        }
        match kind {
            "product" => v.iter().product(),
            "average" => v.iter().sum::<f64>() / v.len() as f64,
            "minimum" => v.iter().copied().fold(f64::MAX, f64::min),
            "maximum" => v.iter().copied().fold(f64::MIN, f64::max),
            _ => v.iter().sum(),
        }
    };
    // Sums of decimal fractions without the last digits of noise.
    v.is_finite().then(|| fmt_num((v * 1e6).round() / 1e6))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls_and_formats() {
        let a = call_args(r#"AFNumber_Format(2, 0, 0, 0, "\u20a9", true);"#, "AFNumber_Format").unwrap();
        assert_eq!((a[0].num(), a[4].str(), a[5].truth()), (2.0, "₩".into(), true));
        assert_eq!(call_args("AFSimple_Calculate(\"SUM\", new Array (\"a\", \"b\"));", "AFSimple_Calculate").unwrap()[1], Arg::List(vec!["a".into(), "b".into()]));
        assert!(call_args("AFNumber_Format(app.x(), 1)", "AFNumber_Format").is_none());
        let num = json!({ "format": { "kind": "number", "decimals": 2, "separators": 0, "currency": "$", "before": true, "negative": 2 }, "validate": { "min": 0, "max": 5000 } });
        assert_eq!(accept(&num, "$1,234.5"), Ok("1234.5".into()));
        assert_eq!(shown(&num, "1234.5"), "$1,234.50");
        assert_eq!(shown(&num, "-3"), "($3.00)");
        assert_eq!((accept(&num, "9999"), accept(&num, "abc")), (Err("range"), Err("number")));
        let eu = json!({ "format": { "kind": "number", "decimals": 1, "separators": 2 } });
        assert_eq!(accept(&eu, "1.234,56"), Ok("1234.56".into()));
        assert_eq!(shown(&eu, "1234.56"), "1.234,6");
        let pc = json!({ "format": { "kind": "percent", "decimals": 1 } });
        assert_eq!((accept(&pc, "12.5%"), shown(&pc, "0.125")), (Ok("0.125".into()), "12.5%".into()));
    }

    #[test]
    fn dates() {
        let d = |p: &str| json!({ "format": { "kind": "date", "pattern": p } });
        assert_eq!(accept(&d("yyyy-mm-dd"), "2026. 12. 9."), Ok("2026-12-09".into()));
        assert_eq!(accept(&d("yyyy-mm-dd"), "20261209"), Ok("2026-12-09".into()));
        assert_eq!(accept(&d("mmm d, yyyy"), "dec 9 2026"), Ok("Dec 9, 2026".into()));
        assert_eq!(accept(&d("mm/dd/yyyy"), "2026-12-09"), Ok("12/09/2026".into()));
        assert_eq!(accept(&d("dddd, d mmmm yy"), "9 December 26").as_deref(), Ok("Wednesday, 9 December 26"));
        assert_eq!(accept(&d("yyyy-mm-dd"), "2026-02-30"), Err("date"));
        let t = json!({ "format": { "kind": "time", "pattern": "h:MM tt" } });
        assert_eq!(accept(&t, "3:05 pm"), Ok("3:05 pm".into()));
    }

    #[test]
    fn formulas() {
        let c = |f: &str| {
            calculate(&json!({ "kind": "formula", "formula": f }), &|n| match n {
                "price" => Some(2.5),
                "my count" => Some(4.0),
                _ => None,
            })
        };
        assert_eq!(c("price * \"my count\" + 1"), Some("11".into()));
        assert_eq!(c("(1 + 2) * -3 / 0"), Some("0".into()));
        assert_eq!(c("1 +"), None);
        assert!(parse("2 $ 3").is_err());
        assert_eq!(calculate(&json!({ "kind": "average", "fields": ["price", "none", "my count"] }), &|n| (n != "none").then_some(3.0)), Some("3".into()));
    }
}
