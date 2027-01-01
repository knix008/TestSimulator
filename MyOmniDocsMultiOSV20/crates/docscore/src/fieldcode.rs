//! Fields kept whole as their instruction and the result they showed last: `fld:<instruction>\u{1f}<result>`
//! (REF, PAGEREF, NOTEREF, STYLEREF, DOCPROPERTY, NUMWORDS, NUMCHARS, SECTION, SECTIONPAGES, FILLIN, ASK,
//! SET, IF, INCLUDETEXT, QUOTE, page and date fields with switches …). The files keep the instruction and
//! the result; `evaluate` works the results out again (Update fields), with the general switches
//! (`\* format`, `\# number picture`, `\@ date picture`). The editor shows such a field as
//! `span.field[data-field="fld:<instruction>"]` holding its result.
//!
//! A field inside another's instruction (`IF { REF a } = "x" …`) stands between `\u{2}` and `\u{3}` in it.

use crate::model::Document;
use std::collections::HashMap;

pub const PREFIX: &str = "fld:";
const SEP: char = '\u{1f}';

/// The field of an instruction and its result.
pub fn make(instr: &str, result: &str) -> String {
    format!("{PREFIX}{}{SEP}{}", instr.trim().replace(SEP, " "), result.replace(SEP, " "))
}

/// (instruction, result) of a kept field.
pub fn split(field: &str) -> Option<(&str, &str)> {
    let rest = field.strip_prefix(PREFIX)?;
    Some(rest.split_once(SEP).unwrap_or((rest, "")))
}

pub fn is_code(field: &str) -> bool {
    field.starts_with(PREFIX)
}

/// The field with another result.
pub fn with_result(field: &str, result: &str) -> String {
    split(field).map(|(instr, _)| make(instr, result)).unwrap_or_else(|| field.to_string())
}

/// An instruction with its nested fields marked by printable brackets (for XML and HTML attributes,
/// which cannot hold the marks): `IF ⟦REF a⟧ = "x"`.
pub fn printable(instr: &str) -> String {
    instr.replace('\u{2}', "\u{27e6}").replace('\u{3}', "\u{27e7}")
}

/// The other way round.
pub fn from_printable(text: &str) -> String {
    text.replace('\u{27e6}', "\u{2}").replace('\u{27e7}', "\u{3}")
}

/// The flt number of a field kind in the binary format (0x01 when it has none).
pub fn flt(instr: &str) -> u8 {
    match name(instr).as_str() {
        "REF" => 3,
        "PAGEREF" => 37,
        "NOTEREF" => 72,
        "STYLEREF" => 10,
        "DOCPROPERTY" => 85,
        "NUMWORDS" => 27,
        "NUMCHARS" => 28,
        "SECTION" => 65,
        "SECTIONPAGES" => 66,
        "FILLIN" => 39,
        "ASK" => 38,
        "SET" => 6,
        "IF" => 7,
        "INCLUDETEXT" => 68,
        "QUOTE" => 35,
        "TC" => 9,
        "SKIPIF" => 43,
        "NEXTIF" => 42,
        "MERGESEQ" => 75,
        "PAGE" => 33,
        "NUMPAGES" => 26,
        "DATE" => 31,
        "TIME" => 32,
        "TITLE" => 15,
        "SUBJECT" => 16,
        "AUTHOR" => 17,
        "KEYWORDS" => 18,
        "COMMENTS" => 19,
        "LASTSAVEDBY" => 20,
        "CREATEDATE" => 21,
        "SAVEDATE" => 22,
        "PRINTDATE" => 23,
        "REVNUM" => 24,
        "EDITTIME" => 25,
        "FILENAME" => 29,
        "TEMPLATE" => 30,
        "USERNAME" => 60,
        "USERINITIALS" => 61,
        "USERADDRESS" => 62,
        "ADDRESSBLOCK" => 93,
        "GREETINGLINE" => 94,
        "LISTNUM" => 90,
        "AUTONUM" => 54,
        "COMPARE" => 80,
        "FILESIZE" => 69,
        "INFO" => 14,
        _ => 1,
    }
}

/// The first word of an instruction, in capitals (REF, PAGEREF …).
pub fn name(instr: &str) -> String {
    instr.trim().split(|c: char| c.is_whitespace() || c == '\\').next().unwrap_or("").to_ascii_uppercase()
}

/// Field kinds kept whole when a file is read.
pub const KEPT: &[&str] = &[
    "REF", "PAGEREF", "NOTEREF", "STYLEREF", "DOCPROPERTY", "NUMWORDS", "NUMCHARS", "SECTION", "SECTIONPAGES", "FILLIN", "ASK", "SET", "IF", "INCLUDETEXT", "SKIPIF", "NEXTIF", "MERGESEQ", "ADDRESSBLOCK", "GREETINGLINE", "KEYWORDS",
    "SUBJECT", "COMMENTS", "LASTSAVEDBY", "REVNUM", "TEMPLATE", "USERNAME", "USERINITIALS", "USERADDRESS", "EDITTIME", "FILESIZE", "QUOTE", "COMPARE", "TC", "LISTNUM", "AUTONUM", "CREATEDATE", "SAVEDATE", "PRINTDATE", "INFO", "AUTONUMLGL",
];

/// Whether a field read from a file is kept whole: one of KEPT, or a page, date or document field with
/// switches of its own (the plain ones are the editor's simple fields).
pub fn kept(instr: &str) -> bool {
    let n = name(instr);
    if KEPT.contains(&n.as_str()) {
        return true;
    }
    if !matches!(n.as_str(), "PAGE" | "NUMPAGES" | "DATE" | "TIME" | "TITLE" | "AUTHOR" | "FILENAME") {
        return false;
    }
    let code = parse(instr);
    code.switches.iter().any(|(s, v)| match (s.as_str(), n.as_str()) {
        ("*", _) => !matches!(v.to_ascii_uppercase().as_str(), "MERGEFORMAT" | "CHARFORMAT" | "ARABIC"),
        ("@", "DATE") => v != "yyyy-MM-dd",
        ("@", "TIME") => v != "HH:mm",
        _ => true,
    }) || !code.args.is_empty()
}

/// A parsed instruction: its kind, its words and its switches (`\h`, `\* roman`, `\@ "d MMMM yyyy"` …).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Code {
    pub name: String,
    pub args: Vec<String>,
    /// (switch without the backslash, its value or "").
    pub switches: Vec<(String, String)>,
}

impl Code {
    pub fn switch(&self, s: &str) -> Option<&str> {
        self.switches.iter().find(|(k, _)| k == s).map(|(_, v)| v.as_str())
    }
    pub fn has(&self, s: &str) -> bool {
        self.switch(s).is_some()
    }
}

/// The switches that take a value, by field kind.
fn takes_value(kind: &str, switch: &str) -> bool {
    match switch {
        "*" | "#" | "@" => true,
        "d" => matches!(kind, "ASK" | "FILLIN" | "IF"),
        "p" => kind == "TOC",
        "f" | "l" | "c" | "e" | "b" | "s" | "t" | "o" | "a" => !matches!((kind, switch), ("STYLEREF", "l") | ("STYLEREF", "t") | ("REF", "f") | ("REF", "t") | ("PAGEREF", "s")),
        _ => false,
    }
}

/// Splits an instruction into words: quoted parts are one word; nested fields (`\u{2}…\u{3}`) are
/// one word that keeps its marks.
fn words(instr: &str) -> Vec<(String, bool)> {
    let mut out = Vec::new();
    let mut chars = instr.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            chars.next();
            continue;
        }
        if c == '"' || c == '\u{201c}' {
            chars.next();
            let mut w = String::new();
            for ch in chars.by_ref() {
                if ch == '"' || ch == '\u{201d}' {
                    break;
                }
                w.push(ch);
            }
            out.push((w, true));
            continue;
        }
        if c == '\u{2}' {
            let mut depth = 0;
            let mut w = String::new();
            for ch in chars.by_ref() {
                w.push(ch);
                if ch == '\u{2}' {
                    depth += 1;
                } else if ch == '\u{3}' {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
            }
            out.push((w, true));
            continue;
        }
        let mut w = String::new();
        while let Some(&ch) = chars.peek() {
            if ch.is_whitespace() || (ch == '"' && !w.is_empty()) {
                break;
            }
            w.push(ch);
            chars.next();
        }
        out.push((w, false));
    }
    out
}

pub fn parse(instr: &str) -> Code {
    let list = words(instr);
    let mut code = Code::default();
    let mut i = 0;
    if let Some((first, _)) = list.first() {
        code.name = first.to_ascii_uppercase();
        i = 1;
    }
    while i < list.len() {
        let (w, quoted) = &list[i];
        if !quoted && w.starts_with('\\') && w.len() >= 2 {
            let s = w[1..].to_string();
            let value = if takes_value(&code.name, &s.to_ascii_lowercase()) && i + 1 < list.len() && !(!list[i + 1].1 && list[i + 1].0.starts_with('\\')) {
                i += 1;
                list[i].0.clone()
            } else {
                String::new()
            };
            let key = if s == "*" || s == "#" || s == "@" { s } else { s.to_ascii_lowercase() };
            code.switches.push((key, value));
        } else {
            code.args.push(w.clone());
        }
        i += 1;
    }
    code
}

// ───────────────────────── OpenDocument

/// A kept field as OpenDocument text: its own element where the format has one (a reference to a
/// bookmark, a text input, a word or letter count, a document property), else a span; either way with
/// `omd:field` for reading it back whole.
pub fn odt_xml(field: &str) -> String {
    let esc = crate::util::xml_escape;
    let Some((instr, result)) = split(field) else { return String::new() };
    let code = parse(instr);
    let own = format!(r#" omd:field="fld:{}""#, esc(&printable(instr)));
    let shown = esc(result);
    let arg = code.args.first().cloned().unwrap_or_default();
    match code.name.as_str() {
        "REF" | "PAGEREF" => {
            let format = if code.name == "PAGEREF" { "page" } else if code.has("w") { "number-all-superior" } else if code.has("r") { "number" } else if code.has("n") { "number-no-superior" } else if code.has("p") { "direction" } else { "text" };
            format!(r#"<text:bookmark-ref text:reference-format="{format}" text:ref-name="{}"{own}>{shown}</text:bookmark-ref>"#, esc(&arg))
        }
        "FILLIN" => format!(r#"<text:text-input text:description="{}"{own}>{shown}</text:text-input>"#, esc(&arg)),
        "NUMWORDS" => format!(r#"<text:word-count style:num-format="1"{own}>{shown}</text:word-count>"#),
        "NUMCHARS" => format!(r#"<text:character-count style:num-format="1"{own}>{shown}</text:character-count>"#),
        "DOCPROPERTY" => match arg.to_ascii_lowercase().as_str() {
            "title" => format!("<text:title{own}>{shown}</text:title>"),
            "subject" => format!("<text:subject{own}>{shown}</text:subject>"),
            "keywords" => format!("<text:keywords{own}>{shown}</text:keywords>"),
            "comments" => format!("<text:description{own}>{shown}</text:description>"),
            _ => format!(r#"<text:user-defined text:name="{}"{own}>{shown}</text:user-defined>"#, esc(&arg)),
        },
        _ => format!("<text:span{own}>{shown}</text:span>"),
    }
}

/// An OpenDocument field element read back: one of ours (`omd:field`) with the text it shows, or
/// another program's reference to a bookmark, text input, count or property.
pub fn from_odt(kind: &str, own: Option<&str>, attr: &dyn Fn(&str) -> Option<String>, text: &str) -> Option<String> {
    if let Some(own) = own.and_then(|o| o.strip_prefix(PREFIX)) {
        return Some(make(&from_printable(own), text));
    }
    let instr = match kind {
        "bookmark-ref" => {
            let name = attr("ref-name")?;
            match attr("reference-format").as_deref() {
                Some("page") => format!("PAGEREF {name} \\h"),
                Some("number-all-superior") => format!("REF {name} \\w \\h"),
                Some("number") => format!("REF {name} \\r \\h"),
                Some("number-no-superior") => format!("REF {name} \\n \\h"),
                Some("direction") => format!("REF {name} \\p \\h"),
                _ => format!("REF {name} \\h"),
            }
        }
        "text-input" => format!("FILLIN \"{}\"", attr("description").unwrap_or_default().replace('"', "'")),
        "word-count" => "NUMWORDS".into(),
        "character-count" => "NUMCHARS".into(),
        "user-defined" => format!("DOCPROPERTY \"{}\"", attr("name")?.replace('"', "'")),
        "subject" => "DOCPROPERTY Subject".into(),
        "keywords" => "DOCPROPERTY Keywords".into(),
        "description" => "DOCPROPERTY Comments".into(),
        _ => return None,
    };
    Some(make(&instr, text))
}

// ───────────────────────── formats

const ONES: [&str; 20] = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS: [&str; 10] = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/// A number in words: 123 → one hundred twenty-three.
pub fn card_text(n: i64) -> String {
    if n < 0 {
        return format!("minus {}", card_text(-n));
    }
    let n = n as u64;
    fn under_thousand(n: u64) -> String {
        let mut parts = Vec::new();
        if n >= 100 {
            parts.push(format!("{} hundred", ONES[(n / 100) as usize]));
        }
        let rest = n % 100;
        if rest > 0 || n == 0 {
            parts.push(if rest < 20 { ONES[rest as usize].to_string() } else if rest % 10 == 0 { TENS[(rest / 10) as usize].to_string() } else { format!("{}-{}", TENS[(rest / 10) as usize], ONES[(rest % 10) as usize]) });
        }
        parts.join(" ")
    }
    if n < 1000 {
        return under_thousand(n);
    }
    let scales = [(1_000_000_000, "billion"), (1_000_000, "million"), (1_000, "thousand")];
    let mut left = n;
    let mut parts = Vec::new();
    for (size, word) in scales {
        if left >= size {
            parts.push(format!("{} {word}", card_text((left / size) as i64)));
            left %= size;
        }
    }
    if left > 0 {
        parts.push(under_thousand(left));
    }
    parts.join(" ")
}

/// The ordinal in words: 21 → twenty-first.
pub fn ord_text(n: i64) -> String {
    let card = card_text(n);
    let (head, last) = match card.rfind([' ', '-']) {
        Some(at) => (&card[..=at], &card[at + 1..]),
        None => ("", card.as_str()),
    };
    let last = match last {
        "one" => "first".to_string(),
        "two" => "second".to_string(),
        "three" => "third".to_string(),
        "five" => "fifth".to_string(),
        "eight" => "eighth".to_string(),
        "nine" => "ninth".to_string(),
        "twelve" => "twelfth".to_string(),
        w if w.ends_with('y') => format!("{}ieth", &w[..w.len() - 1]),
        w => format!("{w}th"),
    };
    format!("{head}{last}")
}

pub fn roman(mut n: i64) -> String {
    if n <= 0 || n >= 4000 {
        return n.to_string();
    }
    let table = [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")];
    let mut out = String::new();
    for (v, s) in table {
        while n >= v {
            out.push_str(s);
            n -= v;
        }
    }
    out
}

/// a, b … z, aa, bb … (as the DOCX layout counts letters).
pub fn alpha(n: i64) -> String {
    if n <= 0 {
        return n.to_string();
    }
    let letter = (b'a' + ((n - 1) % 26) as u8) as char;
    letter.to_string().repeat(((n - 1) / 26 + 1) as usize)
}

const GANADA: [char; 14] = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차', '카', '타', '파', '하'];
const CHOSUNG: [char; 14] = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

/// A number in one of the `\*` formats (Arabic, roman, ROMAN, alphabetic, ALPHABETIC, ArabicDash,
/// Ordinal, CardText, OrdText, Hex, GANADA, CHOSUNG, CircleNum, DollarText).
pub fn number(n: i64, format: &str) -> String {
    let lower = format.to_ascii_lowercase();
    let pick = |list: &[char]| if n >= 1 { list[((n - 1) % list.len() as i64) as usize].to_string() } else { n.to_string() };
    match lower.as_str() {
        "roman" => {
            if format.starts_with('R') && format.chars().nth(1).is_some_and(|c| c.is_uppercase()) {
                roman(n).to_uppercase()
            } else {
                roman(n)
            }
        }
        "alphabetic" => {
            if format.starts_with('A') && format.chars().nth(1).is_some_and(|c| c.is_uppercase()) {
                alpha(n).to_uppercase()
            } else {
                alpha(n)
            }
        }
        "arabicdash" => format!("- {n} -"),
        "ordinal" => {
            let suffix = match (n % 100, n % 10) {
                (11..=13, _) => "th",
                (_, 1) => "st",
                (_, 2) => "nd",
                (_, 3) => "rd",
                _ => "th",
            };
            format!("{n}{suffix}")
        }
        "cardtext" => card_text(n),
        "ordtext" => ord_text(n),
        "hex" => format!("{n:X}"),
        "ganada" => pick(&GANADA),
        "chosung" => pick(&CHOSUNG),
        "circlenum" if (1..=20).contains(&n) => char::from_u32(0x2460 + n as u32 - 1).map(String::from).unwrap_or_default(),
        "dollartext" => format!("{} and 00/100", card_text(n)),
        _ => n.to_string(),
    }
}

/// Text in one of the case formats: Upper, Lower, FirstCap, Caps.
pub fn case(text: &str, format: &str) -> Option<String> {
    Some(match format.to_ascii_lowercase().as_str() {
        "upper" => text.to_uppercase(),
        "lower" => text.to_lowercase(),
        "firstcap" => {
            let mut c = text.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        }
        "caps" => text.split(' ').map(|w| {
            let mut c = w.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase()).unwrap_or_default()
        }).collect::<Vec<_>>().join(" "),
        _ => return None,
    })
}

/// A number in a `\#` picture: 0 (a digit always), # (a digit if any), the grouping comma, the
/// decimal point, text in quotes or as it is ("#,##0.00 원", "$#,##0", "0%").
pub fn picture(value: f64, pic: &str) -> String {
    let pic = pic.trim().trim_matches('"');
    // positive;negative;zero
    let parts: Vec<&str> = pic.split(';').collect();
    let (pic, value) = match (parts.len(), value) {
        (n, v) if n >= 3 && v == 0.0 => (parts[2], v),
        (n, v) if n >= 2 && v < 0.0 => (parts[1], -v),
        _ => (parts[0], value),
    };
    let first = pic.find(['0', '#']).unwrap_or(pic.len());
    let last = pic.rfind(['0', '#']).map(|i| i + 1).unwrap_or(first);
    let (before, body, after) = (&pic[..first], &pic[first..last], &pic[last..]);
    let grouping = body.contains(',');
    let (int_pic, frac_pic) = body.split_once('.').unwrap_or((body, ""));
    let places = frac_pic.chars().filter(|c| *c == '0' || *c == '#').count();
    let min_places = frac_pic.chars().filter(|c| *c == '0').count();
    let negative = value < 0.0;
    let scaled = if after.contains('%') { value.abs() * 100.0 } else { value.abs() };
    let text = format!("{:.*}", places, scaled);
    let (int_part, frac_part) = text.split_once('.').unwrap_or((&text, ""));
    let mut frac = frac_part.to_string();
    while frac.len() > min_places && frac.ends_with('0') {
        frac.pop();
    }
    let min_int = int_pic.chars().filter(|c| *c == '0').count();
    let mut int_part = int_part.trim_start_matches('0').to_string();
    while int_part.len() < min_int {
        int_part.insert(0, '0');
    }
    if grouping {
        let digits: Vec<char> = int_part.chars().collect();
        let mut g = String::new();
        for (i, d) in digits.iter().enumerate() {
            if i > 0 && (digits.len() - i) % 3 == 0 {
                g.push(',');
            }
            g.push(*d);
        }
        int_part = g;
    }
    let mut out = format!("{}{}{int_part}", before.replace('\'', ""), if negative { "-" } else { "" });
    if !frac.is_empty() {
        out.push('.');
        out.push_str(&frac);
    }
    out.push_str(&after.replace('\'', ""));
    out
}

const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_KO: [&str; 7] = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/// A moment as (year, month, day, hour, minute, second) from "2026-12-21T09:05:03" (or a date alone).
pub fn moment(iso: &str) -> Option<(i64, i64, i64, i64, i64, i64)> {
    let (date, time) = iso.trim().split_once(['T', ' ']).unwrap_or((iso.trim(), ""));
    let mut d = date.split('-').map(|x| x.trim().parse::<i64>().ok());
    let (y, m, dd) = (d.next()??, d.next()??, d.next()??);
    let mut t = time.split([':', '.', 'Z', '+']).map(|x| x.trim().parse::<i64>().unwrap_or(0));
    Some((y, m, dd, t.next().unwrap_or(0), t.next().unwrap_or(0), t.next().unwrap_or(0)))
}

fn weekday(y: i64, m: i64, d: i64) -> usize {
    // Zeller's congruence, 0 = Sunday.
    let (y, m) = if m < 3 { (y - 1, m + 12) } else { (y, m) };
    let k = y % 100;
    let j = y / 100;
    let h = (d + 13 * (m + 1) / 5 + k + k / 4 + j / 4 + 5 * j) % 7;
    ((h + 6) % 7) as usize
}

/// A moment in a `\@` picture: yyyy yy MMMM MMM MM M dddd ddd dd d HH H hh h mm ss am/pm AM/PM, text in
/// quotes; Korean names with `korean`.
pub fn date_picture(when: (i64, i64, i64, i64, i64, i64), pic: &str, korean: bool) -> String {
    let (y, mo, d, h, mi, s) = when;
    let chars: Vec<char> = pic.trim_matches('"').chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let run = |c: char, i: usize| chars[i..].iter().take_while(|x| **x == c).count();
    while i < chars.len() {
        let c = chars[i];
        let n = run(c, i).max(1);
        match c {
            '\'' => {
                i += 1;
                while i < chars.len() && chars[i] != '\'' {
                    out.push(chars[i]);
                    i += 1;
                }
                i += 1;
                continue;
            }
            'y' | 'Y' => out.push_str(&if n <= 2 { format!("{:02}", y % 100) } else { format!("{y}") }),
            'M' => out.push_str(&match n {
                1 => mo.to_string(),
                2 => format!("{mo:02}"),
                3 if korean => format!("{mo}월"),
                3 => MONTHS[(mo - 1).clamp(0, 11) as usize][..3].to_string(),
                _ if korean => format!("{mo}월"),
                _ => MONTHS[(mo - 1).clamp(0, 11) as usize].to_string(),
            }),
            'd' | 'D' => out.push_str(&match n {
                1 => d.to_string(),
                2 => format!("{d:02}"),
                3 if korean => DAYS_KO[weekday(y, mo, d)].chars().next().unwrap_or(' ').to_string(),
                3 => DAYS[weekday(y, mo, d)][..3].to_string(),
                _ if korean => DAYS_KO[weekday(y, mo, d)].to_string(),
                _ => DAYS[weekday(y, mo, d)].to_string(),
            }),
            'H' => out.push_str(&if n >= 2 { format!("{h:02}") } else { h.to_string() }),
            'h' => {
                let h12 = if h % 12 == 0 { 12 } else { h % 12 };
                out.push_str(&if n >= 2 { format!("{h12:02}") } else { h12.to_string() });
            }
            'm' => out.push_str(&if n >= 2 { format!("{mi:02}") } else { mi.to_string() }),
            's' | 'S' => out.push_str(&if n >= 2 { format!("{s:02}") } else { s.to_string() }),
            'a' | 'A' if chars[i..].iter().take(5).collect::<String>().eq_ignore_ascii_case("am/pm") => {
                let pm = h >= 12;
                let word = if korean { if pm { "오후" } else { "오전" } } else if pm { "PM" } else { "AM" };
                out.push_str(&if c == 'a' && !korean { word.to_lowercase() } else { word.to_string() });
                i += 5;
                continue;
            }
            other => {
                out.push(other);
                i += 1;
                continue;
            }
        }
        i += n;
    }
    out
}

/// The general switches on a result: `\*` (number and case formats), `\#`, `\@`.
pub fn format(result: &str, code: &Code, korean: bool) -> String {
    let mut out = result.to_string();
    if let Some(pic) = code.switch("@") {
        if let Some(when) = moment(&out) {
            out = date_picture(when, pic, korean);
        }
    }
    if let Some(pic) = code.switch("#") {
        if let Ok(v) = out.trim().replace(',', "").parse::<f64>() {
            out = picture(v, pic);
        }
    }
    for (s, v) in &code.switches {
        if s != "*" {
            continue;
        }
        if let Some(c) = case(&out, v) {
            out = c;
        } else if !matches!(v.to_ascii_lowercase().as_str(), "mergeformat" | "charformat") {
            if let Ok(n) = out.trim().parse::<i64>() {
                out = number(n, v);
            }
        }
    }
    out
}

// ───────────────────────── evaluating

/// What the editor knows of a bookmark: its text, the page it is on, the number of its paragraph
/// (as shown, relative and full: 2, 2.1(a) …), the note number when it holds a note's mark, and
/// its place in the document (for "above" / "below").
#[derive(Debug, Clone, Default, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Mark {
    pub text: String,
    pub page: String,
    pub number: String,
    pub full: String,
    pub note: String,
    pub order: f64,
}

/// One field to work out: its instruction and what the editor knows of where it is.
#[derive(Debug, Clone, Default, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub code: String,
    pub page: i64,
    pub pages: i64,
    pub section: i64,
    pub section_pages: i64,
    /// The text STYLEREF finds (the editor looks for the paragraph of that style).
    pub styleref: String,
    /// The result it shows now (kept when nothing better is known).
    pub result: String,
    pub order: f64,
}

#[derive(Debug, Clone, Default, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Env {
    /// Now, local time: "2026-12-21T09:05:00".
    pub now: String,
    pub file: String,
    pub user: String,
    pub marks: HashMap<String, Mark>,
    /// The answers to ASK and FILLIN, by their prompt (none: the default `\d`).
    pub answers: HashMap<String, String>,
    pub korean: bool,
}

/// The words of a text, as the word count counts them.
pub fn word_count(text: &str) -> usize {
    text.split_whitespace().count()
}

/// Works out every field of `items` in order (SET defines what REF and IF read later).
pub fn evaluate(doc: &Document, items: &[Item], env: &Env) -> Vec<String> {
    let mut vars: HashMap<String, String> = HashMap::new();
    items.iter().map(|item| one(doc, &item.code, item, env, &mut vars)).collect()
}

fn unnest(doc: &Document, instr: &str, item: &Item, env: &Env, vars: &mut HashMap<String, String>) -> String {
    // Each nested field (\u{2}…\u{3}) by its result.
    let mut out = String::new();
    let mut depth = 0;
    let mut inner = String::new();
    for c in instr.chars() {
        match c {
            '\u{2}' => {
                if depth > 0 {
                    inner.push(c);
                }
                depth += 1;
            }
            '\u{3}' if depth > 0 => {
                depth -= 1;
                if depth == 0 {
                    let v = one(doc, &inner, item, env, vars);
                    out.push_str(&format!("\"{}\"", v.replace('"', "'")));
                    inner.clear();
                } else {
                    inner.push(c);
                }
            }
            _ if depth > 0 => inner.push(c),
            _ => out.push(c),
        }
    }
    out
}

fn property(doc: &Document, name: &str) -> Option<String> {
    let m = &doc.meta;
    Some(match name.to_ascii_lowercase().replace(' ', "").as_str() {
        "title" => m.title.clone(),
        "subject" => m.subject.clone(),
        "author" => m.author.clone(),
        "keywords" => m.keywords.clone(),
        "comments" | "description" => m.description.clone(),
        "company" => m.company.clone(),
        "manager" => m.manager.clone(),
        "category" => m.category.clone(),
        "createtime" | "created" => m.created.clone(),
        "lastsavedtime" | "modified" => m.modified.clone(),
        "language" => m.language.clone(),
        other => m.custom.iter().chain(&m.variables).find(|p| p[0].to_ascii_lowercase().replace(' ', "") == other).map(|p| p[1].clone())?,
    })
}

fn compare(left: &str, op: &str, right: &str) -> bool {
    let (l, r) = (left.trim(), right.trim());
    if let (Ok(a), Ok(b)) = (l.parse::<f64>(), r.parse::<f64>()) {
        return match op {
            "=" => a == b,
            "<>" => a != b,
            "<" => a < b,
            ">" => a > b,
            "<=" => a <= b,
            ">=" => a >= b,
            _ => false,
        };
    }
    match op {
        "=" | "<>" => {
            let same = if r.contains(['*', '?']) { crate::merge::test(l, "=", r) } else { l.eq_ignore_ascii_case(r) };
            (op == "=") == same
        }
        "<" => l < r,
        ">" => l > r,
        "<=" => l <= r,
        ">=" => l >= r,
        _ => false,
    }
}

/// IF left op right "then" "else" (after the nested fields are worked out).
pub fn if_result(code: &Code, vars: &HashMap<String, String>) -> String {
    let a = &code.args;
    let value = |w: &str| vars.get(w).cloned().unwrap_or_else(|| w.to_string());
    if a.len() >= 3 && ["=", "<>", "<", ">", "<=", ">="].contains(&a[1].as_str()) {
        let yes = compare(&value(&a[0]), &a[1], &value(&a[2]));
        return if yes { a.get(3).cloned().unwrap_or_default() } else { a.get(4).cloned().unwrap_or_default() };
    }
    // IF expression "then" "else": true unless 0 or empty.
    let yes = a.first().map(|w| { let v = value(w); !(v.trim().is_empty() || v.trim() == "0") }).unwrap_or(false);
    if yes { a.get(1).cloned().unwrap_or_default() } else { a.get(2).cloned().unwrap_or_default() }
}

fn one(doc: &Document, instr: &str, item: &Item, env: &Env, vars: &mut HashMap<String, String>) -> String {
    let flat = if instr.contains('\u{2}') { unnest(doc, instr, item, env, vars) } else { instr.to_string() };
    let code = parse(&flat);
    let arg = |i: usize| code.args.get(i).cloned().unwrap_or_default();
    let now = moment(&env.now).unwrap_or((2000, 1, 1, 0, 0, 0));
    let date_of = |iso: &str, pic: &str| moment(iso).map(|w| date_picture(w, pic, env.korean)).unwrap_or_default();
    let default_date = if env.korean { "yyyy-MM-dd" } else { "M/d/yyyy" };
    let mark = |name: &str| env.marks.get(name).or_else(|| env.marks.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v));
    let raw: String = match code.name.as_str() {
        "PAGE" => item.page.to_string(),
        "NUMPAGES" => item.pages.to_string(),
        "SECTION" => item.section.to_string(),
        "SECTIONPAGES" => item.section_pages.to_string(),
        "NUMWORDS" => word_count(&doc.plain_text()).to_string(),
        "NUMCHARS" => doc.plain_text().chars().filter(|c| !c.is_whitespace()).count().to_string(),
        "DATE" | "TIME" => {
            let pic = code.switch("@").map(String::from).unwrap_or_else(|| if code.name == "TIME" { "HH:mm".into() } else { default_date.into() });
            return format(&date_picture(now, &pic, env.korean), &Code { switches: code.switches.iter().filter(|(s, _)| s != "@").cloned().collect(), ..code.clone() }, env.korean);
        }
        "CREATEDATE" | "SAVEDATE" | "PRINTDATE" => {
            let iso = match code.name.as_str() {
                "CREATEDATE" => doc.meta.created.clone(),
                "SAVEDATE" => doc.meta.modified.clone(),
                _ => env.now.clone(),
            };
            let pic = code.switch("@").unwrap_or(default_date).to_string();
            return date_of(&iso, &pic);
        }
        "TITLE" => doc.meta.title.clone(),
        "AUTHOR" => doc.meta.author.clone(),
        "SUBJECT" => doc.meta.subject.clone(),
        "KEYWORDS" => doc.meta.keywords.clone(),
        "COMMENTS" => doc.meta.description.clone(),
        "LASTSAVEDBY" | "USERNAME" => if env.user.is_empty() { doc.meta.author.clone() } else { env.user.clone() },
        "USERINITIALS" => env.user.split_whitespace().filter_map(|w| w.chars().next()).collect(),
        "FILENAME" => {
            if code.has("p") {
                env.file.clone()
            } else {
                env.file.rsplit(['/', '\\']).next().unwrap_or("").to_string()
            }
        }
        "DOCPROPERTY" | "INFO" => property(doc, &arg(0)).unwrap_or_else(|| item.result.clone()),
        "DOCVARIABLE" => doc.meta.variables.iter().find(|v| v[0].eq_ignore_ascii_case(&arg(0))).map(|v| v[1].clone()).unwrap_or_default(),
        "QUOTE" => code.args.join(" "),
        "SET" => {
            vars.insert(arg(0), arg(1));
            String::new()
        }
        "ASK" => {
            let prompt = arg(1);
            let answer = env.answers.get(&prompt).cloned().or_else(|| code.switch("d").map(String::from)).unwrap_or_default();
            vars.insert(arg(0), answer);
            String::new()
        }
        "FILLIN" => {
            let prompt = arg(0);
            env.answers.get(&prompt).cloned().or_else(|| code.switch("d").map(String::from)).unwrap_or_else(|| item.result.clone())
        }
        "IF" => if_result(&code, vars),
        "REF" | "PAGEREF" | "NOTEREF" | "" => {
            let target = if code.name.is_empty() || !matches!(code.name.as_str(), "REF" | "PAGEREF" | "NOTEREF") { code.name.clone() } else { arg(0) };
            if code.name == "REF" {
                if let Some(v) = vars.get(&target) {
                    return format(v, &code, env.korean);
                }
            }
            let Some(m) = mark(&target) else { return if item.result.is_empty() { if env.korean { "오류! 책갈피가 없습니다.".into() } else { "Error! Reference source not found.".into() } } else { item.result.clone() } };
            let mut text = match code.name.as_str() {
                "PAGEREF" => m.page.clone(),
                "NOTEREF" => m.note.clone(),
                _ if code.has("w") => if m.full.is_empty() { m.number.clone() } else { m.full.clone() },
                _ if code.has("n") || code.has("r") => m.number.clone(),
                _ => m.text.clone(),
            };
            if code.has("p") {
                let word = if m.order < item.order { if env.korean { "위" } else { "above" } } else if env.korean { "아래" } else { "below" };
                text = if code.name == "PAGEREF" || code.has("n") || code.has("r") || code.has("w") { format!("{text} {word}") } else { word.to_string() };
            }
            text
        }
        "STYLEREF" => if item.styleref.is_empty() { item.result.clone() } else { item.styleref.clone() },
        "TC" | "SKIPIF" | "NEXTIF" => String::new(),
        _ => item.result.clone(),
    };
    format(&raw, &code, env.korean)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_switches_and_quotes() {
        let c = parse(r#"REF _Ref123 \h \* MERGEFORMAT"#);
        assert_eq!(c.name, "REF");
        assert_eq!(c.args, vec!["_Ref123"]);
        assert!(c.has("h"));
        assert_eq!(c.switch("*"), Some("MERGEFORMAT"));
        let d = parse(r#"DATE \@ "d MMMM yyyy""#);
        assert_eq!(d.switch("@"), Some("d MMMM yyyy"));
        let f = parse(r#"FILLIN "Your name?" \d "Kim""#);
        assert_eq!(f.args, vec!["Your name?"]);
        assert_eq!(f.switch("d"), Some("Kim"));
    }

    #[test]
    fn formats_numbers_dates_and_pictures() {
        assert_eq!(number(4, "roman"), "iv");
        assert_eq!(number(4, "ROMAN"), "IV");
        assert_eq!(number(28, "ALPHABETIC"), "BB");
        assert_eq!(number(3, "ArabicDash"), "- 3 -");
        assert_eq!(number(22, "Ordinal"), "22nd");
        assert_eq!(number(121, "CardText"), "one hundred twenty-one");
        assert_eq!(number(21, "OrdText"), "twenty-first");
        assert_eq!(number(3, "GANADA"), "다");
        assert_eq!(number(2, "CircleNum"), "②");
        assert_eq!(picture(1234.5, "#,##0.00"), "1,234.50");
        assert_eq!(picture(0.25, "0%"), "25%");
        assert_eq!(picture(-5.0, "0;(0)"), "(5)");
        assert_eq!(date_picture((2026, 12, 21, 15, 4, 0), "dddd, d MMMM yyyy h:mm AM/PM", false), "Monday, 21 December 2026 3:04 PM");
        assert_eq!(date_picture((2026, 12, 21, 9, 0, 0), "yyyy년 M월 d일 dddd", true), "2026년 12월 21일 월요일");
        assert_eq!(case("hello world", "Caps").unwrap(), "Hello World");
    }

    #[test]
    fn works_out_references_and_conditions() {
        let mut doc = Document::default();
        doc.meta.title = "Plan".into();
        doc.meta.custom.push(["Client".into(), "ACME".into()]);
        let mut env = Env { now: "2026-12-21T10:00:00".into(), ..Default::default() };
        env.marks.insert("intro".into(), Mark { text: "Introduction".into(), page: "3".into(), number: "2".into(), full: "1.2".into(), order: 1.0, ..Default::default() });
        let item = |code: &str, order: f64| Item { code: code.into(), page: 5, pages: 9, section: 2, section_pages: 4, order, ..Default::default() };
        let items = vec![
            item(r#"REF intro \h"#, 2.0),
            item(r#"PAGEREF intro \p"#, 2.0),
            item(r#"REF intro \w"#, 0.5),
            item(r#"DOCPROPERTY Client \* Upper"#, 3.0),
            item(r#"SET who "Lee""#, 3.0),
            item("REF who", 3.0),
            item("IF \u{2}REF who\u{3} = \"Lee\" \"yes\" \"no\"", 3.0),
            item(r#"PAGE \* roman"#, 3.0),
            item(r#"SECTIONPAGES"#, 3.0),
            item(r#"DATE \@ "yyyy-MM-dd""#, 3.0),
            item(r#"TITLE \* Upper"#, 3.0),
            item(r#"REF missing"#, 3.0),
        ];
        let out = evaluate(&doc, &items, &env);
        assert_eq!(out, vec!["Introduction", "3 above", "1.2", "ACME", "", "Lee", "yes", "v", "4", "2026-12-21", "PLAN", "Error! Reference source not found."]);
    }

    #[test]
    fn kept_fields() {
        assert!(kept("REF x"));
        assert!(kept(r#"PAGE \* roman"#));
        assert!(!kept(r#"PAGE \* MERGEFORMAT"#));
        assert!(!kept(r#"DATE \@ "yyyy-MM-dd""#));
        assert!(kept(r#"DATE \@ "d MMMM""#));
        assert!(!kept("TOC \\o"));
        let f = make("REF x \\h", "Intro");
        assert_eq!(split(&f), Some(("REF x \\h", "Intro")));
        assert_eq!(split(&with_result(&f, "New")), Some(("REF x \\h", "New")));
    }
}
