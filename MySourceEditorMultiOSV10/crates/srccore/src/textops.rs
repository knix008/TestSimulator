//! Text operations (UltraEdit's Format, Edit and Column menus): sorting and de-duplicating lines, trimming, tabs and
//! spaces, case, line endings, joining and wrapping, numbering, encoding and escaping, and statistics.
//! Each takes the text (the selection or the whole document) and returns the new text.
use base64::Engine as _;
use serde_json::{json, Value};

pub const OPS: &[&str] = &[
    "sortAsc", "sortDesc", "sortNumeric", "sortLength", "sortNatural", "sortReverse", "shuffle", "uniqueLines", "uniqueAdjacent", "duplicatesOnly",
    "trimTrailing", "trimLeading", "trimBoth", "removeBlank", "collapseBlank", "tabsToSpaces", "spacesToTabs", "leadingSpacesToTabs",
    "upper", "lower", "title", "sentence", "invert", "camel", "pascal", "snake", "kebab", "constant",
    "toCrlf", "toLf", "toCr", "joinLines", "splitWords", "wrap", "numberLines", "unnumberLines", "prefixLines", "suffixLines", "reverseChars",
    "base64Encode", "base64Decode", "urlEncode", "urlDecode", "htmlEscape", "htmlUnescape", "jsonEscape", "jsonUnescape", "cEscape", "cUnescape",
    "hexEncode", "hexDecode", "rot13", "toAsciiOnly", "toFullwidth", "toHalfwidth", "removeLineNumbers", "commentLines", "uncommentLines",
    "insertColumn", "deleteColumn", "fillColumn", "numberColumn", "alignColumns", "csvToTsv", "tsvToCsv",
];

fn lines_of(text: &str) -> (Vec<&str>, &'static str, bool) {
    let eol = if text.contains("\r\n") { "\r\n" } else if text.contains('\r') && !text.contains('\n') { "\r" } else { "\n" };
    let trailing = text.ends_with('\n') || text.ends_with('\r');
    let body = text.strip_suffix("\r\n").or_else(|| text.strip_suffix('\n')).or_else(|| text.strip_suffix('\r')).unwrap_or(text);
    let lines: Vec<&str> = if eol == "\r" { body.split('\r').collect() } else { body.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect() };
    (lines, eol, trailing)
}

fn join(lines: Vec<String>, eol: &str, trailing: bool) -> String {
    let mut s = lines.join(eol);
    if trailing {
        s.push_str(eol);
    }
    s
}

fn natural_key(s: &str) -> Vec<(u8, String, u128)> {
    let mut out = Vec::new();
    let mut num = String::new();
    let mut txt = String::new();
    for c in s.chars() {
        if c.is_ascii_digit() {
            if !txt.is_empty() {
                out.push((1, std::mem::take(&mut txt).to_lowercase(), 0));
            }
            num.push(c);
        } else {
            if !num.is_empty() {
                out.push((0, String::new(), num.parse().unwrap_or(u128::MAX)));
                num.clear();
            }
            txt.push(c);
        }
    }
    if !num.is_empty() {
        out.push((0, String::new(), num.parse().unwrap_or(u128::MAX)));
    }
    if !txt.is_empty() {
        out.push((1, txt.to_lowercase(), 0));
    }
    out
}

fn leading_number(s: &str) -> f64 {
    let t = s.trim_start();
    let end = t.char_indices().take_while(|(i, c)| c.is_ascii_digit() || *c == '.' || (*i == 0 && (*c == '-' || *c == '+'))).map(|(i, c)| i + c.len_utf8()).last().unwrap_or(0);
    t[..end].parse().unwrap_or(f64::NEG_INFINITY)
}

fn words(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = s.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        if c.is_alphanumeric() {
            let boundary = c.is_uppercase() && i > 0 && (chars[i - 1].is_lowercase() || (i + 1 < chars.len() && chars[i + 1].is_lowercase() && chars[i - 1].is_uppercase()));
            if boundary && !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            cur.push(c);
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn cap(w: &str) -> String {
    let mut c = w.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase(),
        None => String::new(),
    }
}

/// Converts each identifier-like run in a line (keeps the rest).
fn case_style(text: &str, f: impl Fn(&[String]) -> String) -> String {
    let mut out = String::with_capacity(text.len());
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut String| {
        if !run.is_empty() {
            let w = words(run);
            out.push_str(&f(&w));
            run.clear();
        }
    };
    for c in text.chars() {
        if c.is_alphanumeric() || c == '_' || c == '-' && !run.is_empty() {
            run.push(c);
        } else {
            flush(&mut run, &mut out);
            out.push(c);
        }
    }
    flush(&mut run, &mut out);
    out
}

fn tab_expand(line: &str, tab: usize) -> String {
    let mut out = String::new();
    let mut col = 0;
    for c in line.chars() {
        if c == '\t' {
            let n = tab - col % tab;
            out.extend(std::iter::repeat(' ').take(n));
            col += n;
        } else {
            out.push(c);
            col += 1;
        }
    }
    out
}

fn spaces_to_tabs(line: &str, tab: usize, leading_only: bool) -> String {
    let expanded = tab_expand(line, tab);
    let chars: Vec<char> = expanded.chars().collect();
    let lead = chars.iter().take_while(|c| **c == ' ').count();
    let mut out = String::new();
    let limit = if leading_only { lead } else { chars.len() };
    let mut i = 0;
    while i < chars.len() {
        if i < limit && i % tab == 0 && i + tab <= chars.len() && chars[i..i + tab].iter().all(|c| *c == ' ') && (i + tab <= limit || !leading_only) {
            out.push('\t');
            i += tab;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn wrap_line(line: &str, width: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let indent: String = line.chars().take_while(|c| c.is_whitespace()).collect();
    for w in line.split_whitespace() {
        if !cur.is_empty() && cur.chars().count() + 1 + w.chars().count() > width {
            out.push(std::mem::take(&mut cur));
        }
        if cur.is_empty() {
            cur.push_str(&indent);
        } else {
            cur.push(' ');
        }
        cur.push_str(w);
    }
    if !cur.is_empty() || out.is_empty() {
        out.push(cur);
    }
    out
}

fn html_unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest.find(';').filter(|&e| e <= 10);
        match end {
            Some(e) => {
                let ent = &rest[1..e];
                let ch = match ent {
                    "amp" => Some('&'), "lt" => Some('<'), "gt" => Some('>'), "quot" => Some('"'), "apos" | "#39" => Some('\''), "nbsp" => Some('\u{a0}'), "copy" => Some('©'), "reg" => Some('®'),
                    _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
                    _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
                    _ => None,
                };
                match ch {
                    Some(c) => { out.push(c); rest = &rest[e + 1..]; }
                    None => { out.push('&'); rest = &rest[1..]; }
                }
            }
            None => { out.push('&'); rest = &rest[1..]; }
        }
    }
    out.push_str(rest);
    out
}

fn c_unescape(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match it.next() {
            Some('n') => out.push('\n'), Some('t') => out.push('\t'), Some('r') => out.push('\r'), Some('0') => out.push('\0'),
            Some('\\') => out.push('\\'), Some('"') => out.push('"'), Some('\'') => out.push('\''), Some('a') => out.push('\x07'), Some('b') => out.push('\x08'),
            Some('f') => out.push('\x0c'), Some('v') => out.push('\x0b'), Some('/') => out.push('/'),
            Some('x') => { let h: String = std::iter::from_fn(|| it.next_if(|c| c.is_ascii_hexdigit())).take(2).collect(); if let Some(ch) = u32::from_str_radix(&h, 16).ok().and_then(char::from_u32) { out.push(ch); } }
            Some('u') => {
                let h: String = std::iter::from_fn(|| it.next_if(|c| c.is_ascii_hexdigit())).take(4).collect();
                let mut code = u32::from_str_radix(&h, 16).unwrap_or(0xFFFD);
                // a surrogate pair 😀
                if (0xD800..0xDC00).contains(&code) && it.peek() == Some(&'\\') {
                    let save: Vec<char> = it.clone().take(6).collect();
                    if save.len() == 6 && save[1] == 'u' {
                        let lo: String = save[2..6].iter().collect();
                        if let Ok(l) = u32::from_str_radix(&lo, 16) {
                            if (0xDC00..0xE000).contains(&l) {
                                for _ in 0..6 { it.next(); }
                                code = 0x10000 + ((code - 0xD800) << 10) + (l - 0xDC00);
                            }
                        }
                    }
                }
                out.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
            }
            Some(o) => { out.push('\\'); out.push(o); }
            None => out.push('\\'),
        }
    }
    out
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            let hex = |c: u8| (c as char).to_digit(16).unwrap_or(0) as u8;
            out.push(hex(b[i + 1]) * 16 + hex(b[i + 2]));
            i += 3;
            continue;
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn comment_prefix(lang: &str) -> &'static str {
    match crate::lang::by_id(lang).map(|l| l.syntax.line.first().copied().unwrap_or("")) {
        Some(p) if !p.is_empty() => {
            // the static string of the language table
            crate::lang::by_id(lang).unwrap().syntax.line[0]
        }
        _ => "//",
    }
}

/// Splits a line at character columns [a, b).
fn cols(line: &str, a: usize, b: usize) -> (String, String, String) {
    let chars: Vec<char> = line.chars().collect();
    let a = a.min(chars.len());
    let b = b.min(chars.len()).max(a);
    (chars[..a].iter().collect(), chars[a..b].iter().collect(), chars[b..].iter().collect())
}

pub fn apply(op: &str, text: &str, o: &Value) -> Result<String, String> {
    let out = apply_one(op, text, o)?;
    // "unique" works with every sort: equal neighbours (by the same key) are dropped after sorting
    if o.get("unique").and_then(Value::as_bool).unwrap_or(false) && op.starts_with("sort") && op != "sortAsc" && op != "sortDesc" {
        let (lines, eol, trailing) = lines_of(&out);
        let ci = !o.get("caseSensitive").and_then(Value::as_bool).unwrap_or(false);
        let key = |l: &str| if ci { l.to_lowercase() } else { l.to_string() };
        let mut seen = std::collections::HashSet::new();
        let kept: Vec<String> = lines.into_iter().filter(|l| seen.insert(key(l))).map(str::to_string).collect();
        return Ok(join(kept, eol, trailing));
    }
    Ok(out)
}

fn apply_one(op: &str, text: &str, o: &Value) -> Result<String, String> {
    let num = |k: &str, d: i64| o.get(k).and_then(Value::as_i64).unwrap_or(d);
    let st = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let flag = |k: &str| o.get(k).and_then(Value::as_bool).unwrap_or(false);
    let tab = num("tabSize", 4).clamp(1, 16) as usize;
    let (lines, eol, trailing) = lines_of(text);
    let map_lines = |f: &dyn Fn(&str) -> String| join(lines.iter().map(|l| f(l)).collect(), eol, trailing);
    let ci = !flag("caseSensitive");
    let key = |l: &str| -> String {
        // sort by a column range (UltraEdit "sort by column")
        let from = num("column", 0).max(0) as usize;
        let s: String = if from > 0 { l.chars().skip(from - 1).collect() } else { l.to_string() };
        let s = if flag("ignoreLeading") { s.trim_start().to_string() } else { s };
        if ci { s.to_lowercase() } else { s }
    };
    let out = match op {
        "sortAsc" | "sortDesc" => {
            let mut v: Vec<&str> = lines.clone();
            v.sort_by(|a, b| key(a).cmp(&key(b)).then(a.cmp(b)));
            if op == "sortDesc" { v.reverse(); }
            if flag("unique") { v.dedup_by(|a, b| key(a) == key(b)); }
            join(v.into_iter().map(str::to_string).collect(), eol, trailing)
        }
        "sortNumeric" => {
            let mut v = lines.clone();
            v.sort_by(|a, b| leading_number(a).partial_cmp(&leading_number(b)).unwrap_or(std::cmp::Ordering::Equal).then(a.cmp(b)));
            if flag("descending") { v.reverse(); }
            join(v.into_iter().map(str::to_string).collect(), eol, trailing)
        }
        "sortLength" => {
            let mut v = lines.clone();
            v.sort_by_key(|l| l.chars().count());
            if flag("descending") { v.reverse(); }
            join(v.into_iter().map(str::to_string).collect(), eol, trailing)
        }
        "sortNatural" => {
            let mut v = lines.clone();
            v.sort_by_key(|l| natural_key(l));
            if flag("descending") { v.reverse(); }
            join(v.into_iter().map(str::to_string).collect(), eol, trailing)
        }
        "sortReverse" => join(lines.iter().rev().map(|l| l.to_string()).collect(), eol, trailing),
        "shuffle" => {
            let mut v: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
            let mut seed = num("seed", 0x2545F4914F6CDD1D) as u64 | 1;
            for i in (1..v.len()).rev() {
                seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17;
                v.swap(i, (seed % (i as u64 + 1)) as usize);
            }
            join(v, eol, trailing)
        }
        "uniqueLines" => {
            let mut seen = std::collections::HashSet::new();
            join(lines.iter().filter(|l| seen.insert(key(l))).map(|l| l.to_string()).collect(), eol, trailing)
        }
        "uniqueAdjacent" => {
            let mut v: Vec<String> = Vec::new();
            for l in &lines { if v.last().map(|x| key(x)) != Some(key(l)) { v.push(l.to_string()); } }
            join(v, eol, trailing)
        }
        "duplicatesOnly" => {
            let mut counts = std::collections::HashMap::new();
            for l in &lines { *counts.entry(key(l)).or_insert(0) += 1; }
            let mut seen = std::collections::HashSet::new();
            join(lines.iter().filter(|l| counts[&key(l)] > 1 && seen.insert(key(l))).map(|l| l.to_string()).collect(), eol, trailing)
        }
        "trimTrailing" => map_lines(&|l| l.trim_end().to_string()),
        "trimLeading" => map_lines(&|l| l.trim_start().to_string()),
        "trimBoth" => map_lines(&|l| l.trim().to_string()),
        "removeBlank" => join(lines.iter().filter(|l| !l.trim().is_empty()).map(|l| l.to_string()).collect(), eol, trailing),
        "collapseBlank" => {
            let mut v: Vec<String> = Vec::new();
            for l in &lines { if !(l.trim().is_empty() && v.last().is_some_and(|x| x.trim().is_empty())) { v.push(l.to_string()); } }
            join(v, eol, trailing)
        }
        "tabsToSpaces" => map_lines(&|l| tab_expand(l, tab)),
        "spacesToTabs" => map_lines(&|l| spaces_to_tabs(l, tab, false)),
        "leadingSpacesToTabs" => map_lines(&|l| spaces_to_tabs(l, tab, true)),
        "upper" => text.to_uppercase(),
        "lower" => text.to_lowercase(),
        "title" => {
            let mut out = String::new();
            let mut start = true;
            for c in text.chars() {
                if c.is_alphanumeric() || c == '\'' { if start { out.extend(c.to_uppercase()); } else { out.extend(c.to_lowercase()); } start = false; } else { out.push(c); start = true; }
            }
            out
        }
        "sentence" => {
            let mut out = String::new();
            let mut start = true;
            for c in text.chars() {
                if start && c.is_alphabetic() { out.extend(c.to_uppercase()); start = false; } else { if c.is_alphabetic() { out.extend(c.to_lowercase()); } else { out.push(c); } }
                if matches!(c, '.' | '!' | '?' | '\n') { start = true; }
            }
            out
        }
        "invert" => text.chars().map(|c| if c.is_uppercase() { c.to_lowercase().collect::<String>() } else { c.to_uppercase().collect() }).collect(),
        "camel" => case_style(text, |w| w.iter().enumerate().map(|(i, x)| if i == 0 { x.to_lowercase() } else { cap(x) }).collect()),
        "pascal" => case_style(text, |w| w.iter().map(|x| cap(x)).collect()),
        "snake" => case_style(text, |w| w.iter().map(|x| x.to_lowercase()).collect::<Vec<_>>().join("_")),
        "kebab" => case_style(text, |w| w.iter().map(|x| x.to_lowercase()).collect::<Vec<_>>().join("-")),
        "constant" => case_style(text, |w| w.iter().map(|x| x.to_uppercase()).collect::<Vec<_>>().join("_")),
        "toCrlf" => join(lines.iter().map(|l| l.to_string()).collect(), "\r\n", trailing),
        "toLf" => join(lines.iter().map(|l| l.to_string()).collect(), "\n", trailing),
        "toCr" => join(lines.iter().map(|l| l.to_string()).collect(), "\r", trailing),
        "joinLines" => {
            let sep = if o.get("separator").is_some() { st("separator") } else { " ".into() };
            let v: Vec<&str> = lines.iter().map(|l| if flag("keepSpaces") { *l } else { l.trim() }).filter(|l| !l.is_empty() || flag("keepEmpty")).collect();
            v.join(&crate::search::unescape(&sep))
        }
        "splitWords" => join(text.split_whitespace().map(str::to_string).collect(), eol, false),
        "wrap" => {
            let width = num("width", 80).clamp(10, 1000) as usize;
            join(lines.iter().flat_map(|l| if l.trim().is_empty() { vec![String::new()] } else { wrap_line(l, width) }).collect(), eol, trailing)
        }
        "numberLines" => {
            let start = num("start", 1);
            let step = num("step", 1);
            let width = (start + step * lines.len() as i64).abs().to_string().len();
            let sep = if o.get("separator").is_some() { st("separator") } else { ": ".into() };
            let pad = flag("zeroPad");
            join(lines.iter().enumerate().map(|(i, l)| { let n = start + step * i as i64; if pad { format!("{n:0width$}{sep}{l}") } else { format!("{n:>width$}{sep}{l}") } }).collect(), eol, trailing)
        }
        "unnumberLines" | "removeLineNumbers" => map_lines(&|l| {
            let t = l.trim_start();
            let digits = t.bytes().take_while(|b| b.is_ascii_digit()).count();
            if digits == 0 { return l.to_string(); }
            let rest = &t[digits..];
            rest.strip_prefix(": ").or_else(|| rest.strip_prefix(". ")).or_else(|| rest.strip_prefix('\t')).or_else(|| rest.strip_prefix(' ')).or_else(|| rest.strip_prefix(':')).unwrap_or(rest).to_string()
        }),
        "prefixLines" => { let p = crate::search::unescape(&st("text")); map_lines(&|l| format!("{p}{l}")) }
        "suffixLines" => { let p = crate::search::unescape(&st("text")); map_lines(&|l| format!("{l}{p}")) }
        "reverseChars" => map_lines(&|l| l.chars().rev().collect()),
        "base64Encode" => base64::engine::general_purpose::STANDARD.encode(text.as_bytes()),
        "base64Decode" => {
            let clean: String = text.chars().filter(|c| !c.is_whitespace()).collect();
            let bytes = base64::engine::general_purpose::STANDARD.decode(clean.as_bytes()).or_else(|_| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(clean.trim_end_matches('=').as_bytes())).map_err(|e| format!("base64: {e}"))?;
            String::from_utf8_lossy(&bytes).into_owned()
        }
        "urlEncode" => url_encode(text),
        "urlDecode" => url_decode(text),
        "htmlEscape" => text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;"),
        "htmlUnescape" => html_unescape(text),
        "jsonEscape" => { let s = serde_json::to_string(text).unwrap_or_default(); s[1..s.len() - 1].to_string() }
        "jsonUnescape" => c_unescape(text),
        "cEscape" => text.chars().map(|c| match c { '\n' => "\\n".into(), '\t' => "\\t".into(), '\r' => "\\r".into(), '\\' => "\\\\".into(), '"' => "\\\"".into(), '\0' => "\\0".into(), c if (c as u32) < 0x20 => format!("\\x{:02x}", c as u32), c => c.to_string() }).collect(),
        "cUnescape" => c_unescape(text),
        "hexEncode" => text.as_bytes().iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(if flag("spaced") { " " } else { "" }),
        "hexDecode" => {
            let digits: String = text.replace("0x", "").chars().filter(|c| c.is_ascii_hexdigit()).collect();
            let bytes: Vec<u8> = (0..digits.len() / 2).filter_map(|i| u8::from_str_radix(&digits[i * 2..i * 2 + 2], 16).ok()).collect();
            String::from_utf8_lossy(&bytes).into_owned()
        }
        "rot13" => text.chars().map(|c| match c { 'a'..='z' => (((c as u8 - b'a' + 13) % 26) + b'a') as char, 'A'..='Z' => (((c as u8 - b'A' + 13) % 26) + b'A') as char, c => c }).collect(),
        "toAsciiOnly" => text.chars().filter(|c| c.is_ascii()).collect(),
        "toFullwidth" => text.chars().map(|c| if ('!'..='~').contains(&c) { char::from_u32(c as u32 + 0xFEE0).unwrap_or(c) } else if c == ' ' { '\u{3000}' } else { c }).collect(),
        "toHalfwidth" => text.chars().map(|c| if ('\u{FF01}'..='\u{FF5E}').contains(&c) { char::from_u32(c as u32 - 0xFEE0).unwrap_or(c) } else if c == '\u{3000}' { ' ' } else { c }).collect(),
        "commentLines" => {
            let p = if st("prefix").is_empty() { comment_prefix(&st("lang")).to_string() } else { st("prefix") };
            let indent = lines.iter().filter(|l| !l.trim().is_empty()).map(|l| l.len() - l.trim_start().len()).min().unwrap_or(0);
            map_lines(&|l| if l.trim().is_empty() { l.to_string() } else { format!("{}{} {}", &l[..indent], p, &l[indent..]) })
        }
        "uncommentLines" => {
            let p = if st("prefix").is_empty() { comment_prefix(&st("lang")).to_string() } else { st("prefix") };
            map_lines(&|l| { let t = l.trim_start(); let ind = &l[..l.len() - t.len()]; match t.strip_prefix(p.as_str()) { Some(r) => format!("{ind}{}", r.strip_prefix(' ').unwrap_or(r)), None => l.to_string() } })
        }
        // column operations: [column, column + width) in characters, per line
        "insertColumn" => { let c = num("column", 0).max(0) as usize; let s = crate::search::unescape(&st("text")); map_lines(&|l| { let (a, _, b) = cols(&format!("{l:<c$}"), c, c); format!("{a}{s}{b}") }) }
        "deleteColumn" => { let c = num("column", 0).max(0) as usize; let w = num("width", 1).max(0) as usize; map_lines(&|l| { let (a, _, b) = cols(l, c, c + w); format!("{a}{b}") }) }
        "fillColumn" => { let c = num("column", 0).max(0) as usize; let w = num("width", 1).max(0) as usize; let s = st("text"); map_lines(&|l| { let padded = format!("{l:<width$}", width = c + w); let (a, _, b) = cols(&padded, c, c + w); let fill: String = s.chars().cycle().take(w).collect(); format!("{a}{fill}{b}") }) }
        "numberColumn" => {
            let c = num("column", 0).max(0) as usize;
            let start = num("start", 1);
            let step = num("step", 1);
            let hex = flag("hex");
            let width = if flag("zeroPad") { (start + step * lines.len() as i64).abs().to_string().len() } else { 0 };
            join(lines.iter().enumerate().map(|(i, l)| { let n = start + step * i as i64; let s = if hex { format!("{n:0width$X}") } else { format!("{n:0width$}") }; let (a, _, b) = cols(&format!("{l:<c$}"), c, c); format!("{a}{s}{b}") }).collect(), eol, trailing)
        }
        "alignColumns" => {
            let sep = if st("separator").is_empty() { "=".to_string() } else { st("separator") };
            let at = |l: &str| l.find(sep.as_str()).map(|i| l[..i].trim_end().chars().count());
            let width = lines.iter().filter_map(|l| at(l)).max().unwrap_or(0);
            map_lines(&|l| match l.find(sep.as_str()) { Some(i) => format!("{:<width$} {} {}", l[..i].trim_end(), sep, l[i + sep.len()..].trim_start()), None => l.to_string() })
        }
        "csvToTsv" => map_lines(&|l| split_csv(l).join("\t")),
        "tsvToCsv" => map_lines(&|l| l.split('\t').map(|f| if f.contains([',', '"', '\n']) { format!("\"{}\"", f.replace('"', "\"\"")) } else { f.to_string() }).collect::<Vec<_>>().join(",")),
        _ => return Err(format!("unknown text operation {op}")),
    };
    Ok(out)
}

fn split_csv(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut it = line.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => { cur.push('"'); it.next(); }
            '"' => quoted = !quoted,
            ',' if !quoted => out.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    out.push(cur);
    out
}

/// Word count and friends (UltraEdit's "Word count").
pub fn stats(text: &str) -> Value {
    let (lines, _, _) = lines_of(text);
    let blank = lines.iter().filter(|l| l.trim().is_empty()).count();
    let words = text.split_whitespace().count();
    let chars = text.chars().count();
    let no_space = text.chars().filter(|c| !c.is_whitespace()).count();
    let mut paragraphs = 0;
    let mut in_par = false;
    for l in &lines {
        if l.trim().is_empty() { in_par = false; } else if !in_par { paragraphs += 1; in_par = true; }
    }
    let longest = lines.iter().map(|l| l.chars().count()).max().unwrap_or(0);
    let cjk = text.chars().filter(|c| matches!(*c as u32, 0xAC00..=0xD7A3 | 0x3040..=0x30FF | 0x4E00..=0x9FFF)).count();
    json!({
        "lines": if text.is_empty() { 0 } else { lines.len() }, "blankLines": blank, "words": words, "chars": chars, "charsNoSpaces": no_space,
        "paragraphs": paragraphs, "bytesUtf8": text.len(), "longestLine": longest, "cjk": cjk,
        "crlf": text.matches("\r\n").count(), "lf": text.matches('\n').count() - text.matches("\r\n").count(), "cr": text.matches('\r').count() - text.matches("\r\n").count(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn op(o: &str, t: &str) -> String {
        apply(o, t, &json!({})).unwrap()
    }

    #[test]
    fn sorting_and_unique() {
        assert_eq!(op("sortAsc", "b\nA\nc\n"), "A\nb\nc\n");
        assert_eq!(op("sortNatural", "a10\na2\na1"), "a1\na2\na10");
        assert_eq!(op("uniqueLines", "x\r\ny\r\nX\r\n"), "x\r\ny\r\n");
        assert_eq!(apply("sortDesc", "1\n3\n2", &json!({"unique": true})).unwrap(), "3\n2\n1");
    }

    #[test]
    fn whitespace_and_case() {
        assert_eq!(op("trimTrailing", "a  \nb\t\n"), "a\nb\n");
        assert_eq!(op("tabsToSpaces", "\tx"), "    x");
        assert_eq!(op("leadingSpacesToTabs", "        x  y"), "\t\tx  y");
        assert_eq!(op("snake", "getUserName HTTPServer"), "get_user_name http_server");
        assert_eq!(op("camel", "get_user_name"), "getUserName");
        assert_eq!(op("toCrlf", "a\nb\n"), "a\r\nb\r\n");
    }

    #[test]
    fn encodings_and_columns() {
        assert_eq!(op("base64Decode", &op("base64Encode", "한글 ok")), "한글 ok");
        assert_eq!(op("urlDecode", &op("urlEncode", "a b/가")), "a b/가");
        assert_eq!(op("cUnescape", "a\\n\\u00e9\\ud83d\\ude00"), "a\né😀");
        assert_eq!(apply("numberColumn", "a\nb\nc", &json!({"column": 0, "start": 1, "step": 2})).unwrap(), "1a\n3b\n5c");
        assert_eq!(apply("deleteColumn", "abcd\nefgh", &json!({"column": 1, "width": 2})).unwrap(), "ad\neh");
        assert_eq!(apply("commentLines", "  a\n  b", &json!({"lang": "python"})).unwrap(), "  # a\n  # b");
    }
}
