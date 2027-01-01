//! Number format codes (sections, colours, conditions, dates and times, %, thousands,
//! currency, fractions, scientific, text) and typed-input parsing.

use crate::dates;
use crate::value::{num_text, round15, ErrKind, Value};

/// Display text and, when a section names one, its colour.
#[derive(Debug, Clone, PartialEq)]
pub struct Formatted {
    pub text: String,
    pub color: Option<&'static str>,
    /// `*x`: at this place of the text (UTF-16) the character is repeated to fill the column.
    pub fill: Option<(u32, char)>,
}

/// Marks the place of a repeated character while a text is put together.
const FILL: char = '\u{F8F0}';

fn done(text: String, color: Option<&'static str>) -> Formatted {
    let Some(p) = text.find(FILL) else { return Formatted { text, color, fill: None } };
    let mut it = text[p..].chars().skip(1);
    let ch = it.next();
    let rest: String = it.collect();
    let head = text[..p].to_string();
    let at = head.encode_utf16().count() as u32;
    // Only the first one fills.
    let rest = match rest.find(FILL) {
        Some(q) => format!("{}{}", &rest[..q], rest[q..].chars().skip(2).collect::<String>()),
        None => rest,
    };
    Formatted { text: head + &rest, color, fill: ch.map(|c| (at, c)) }
}

const MONTHS: [&str; 12] =
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_KO: [&str; 7] = ["일", "월", "화", "수", "목", "금", "토"];

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Lit(String),
    /// '0', '#' or '?'.
    Digit(char),
    Dot,
    Comma,
    Percent,
    /// "E+" / "E-".
    Exp(bool),
    Slash,
    At,
    General,
    /// Date / time part: y, yy, yyyy, m…, d…, h, hh, mm (minutes), s, ss, ampm, a/p, aaa, aaaa, .0 fractions.
    Date(String),
    /// [h], [m], [s] elapsed.
    Elapsed(char, usize),
}

#[derive(Debug, Clone, Default)]
struct Section {
    toks: Vec<Tok>,
    color: Option<&'static str>,
    cond: Option<(String, f64)>,
    has_date: bool,
    korean: bool,
    /// The locale of [$-…] (its low word) and its calendar (the high byte pair).
    lcid: u32,
    calendar: u32,
    /// [DBNumN].
    dbnum: u8,
}

fn color_name(name: &str) -> Option<&'static str> {
    Some(match name.to_ascii_lowercase().as_str() {
        "black" | "검정" => "#000000",
        "blue" | "파랑" => "#0000ff",
        "cyan" | "청록" => "#00ffff",
        "green" | "녹색" => "#008000",
        "magenta" | "자홍" => "#ff00ff",
        "red" | "빨강" => "#ff0000",
        "white" | "흰색" => "#ffffff",
        "yellow" | "노랑" => "#ffff00",
        _ => return None,
    })
}

fn split_sections(code: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut quote = false;
    let mut bracket = false;
    let mut esc = false;
    for ch in code.chars() {
        if esc {
            out.last_mut().unwrap().push(ch);
            esc = false;
            continue;
        }
        match ch {
            '\\' if !quote => esc = true,
            '"' => quote = !quote,
            '[' if !quote => bracket = true,
            ']' if !quote => bracket = false,
            ';' if !quote && !bracket => {
                out.push(String::new());
                continue;
            }
            _ => {}
        }
        if ch == '\\' && !quote {
            out.last_mut().unwrap().push(ch);
            continue;
        }
        out.last_mut().unwrap().push(ch);
    }
    out
}

fn parse_section(src: &str) -> Section {
    let mut sec = Section::default();
    let chars: Vec<char> = src.chars().collect();
    let mut i = 0;
    let lit = |toks: &mut Vec<Tok>, s: &str| {
        if let Some(Tok::Lit(prev)) = toks.last_mut() {
            prev.push_str(s);
        } else {
            toks.push(Tok::Lit(s.to_string()));
        }
    };
    while i < chars.len() {
        let c = chars[i];
        let lower = c.to_ascii_lowercase();
        match c {
            '"' => {
                let mut s = String::new();
                i += 1;
                while i < chars.len() && chars[i] != '"' {
                    s.push(chars[i]);
                    i += 1;
                }
                i += 1;
                lit(&mut sec.toks, &s);
                continue;
            }
            '\\' => {
                if let Some(n) = chars.get(i + 1) {
                    lit(&mut sec.toks, &n.to_string());
                }
                i += 2;
                continue;
            }
            '_' => {
                // Space as wide as the next character.
                lit(&mut sec.toks, " ");
                i += 2;
                continue;
            }
            '*' => {
                if let Some(n) = chars.get(i + 1) {
                    lit(&mut sec.toks, &format!("{FILL}{n}"));
                }
                i += 2;
                continue;
            }
            '[' => {
                let end = chars[i..].iter().position(|&x| x == ']').map(|p| i + p).unwrap_or(chars.len());
                let inner: String = chars[i + 1..end.min(chars.len())].iter().collect();
                i = end + 1;
                let il = inner.to_ascii_lowercase();
                if let Some(color) = color_name(&inner) {
                    sec.color = Some(color);
                } else if let Some(n) = il.strip_prefix("color").or_else(|| il.strip_prefix("색")).and_then(|n| n.trim().parse::<usize>().ok()) {
                    sec.color = palette(n);
                } else if let Some(n) = il.strip_prefix("dbnum").and_then(|n| n.parse().ok()) {
                    sec.dbnum = n;
                } else if let Some(rest) = inner.strip_prefix('$') {
                    let (sym, locale) = rest.split_once('-').unwrap_or((rest, ""));
                    lit(&mut sec.toks, sym);
                    if let Ok(n) = u32::from_str_radix(locale.split(',').next().unwrap_or(""), 16) {
                        sec.lcid = n & 0xFFFF;
                        sec.calendar = n >> 16 & 0xFF;
                    }
                    if locale.eq_ignore_ascii_case("412") || locale.to_ascii_lowercase().ends_with("0412") {
                        sec.korean = true;
                    }
                } else if !il.is_empty() && il.chars().all(|x| x == 'h') {
                    sec.toks.push(Tok::Elapsed('h', il.len()));
                    sec.has_date = true;
                } else if !il.is_empty() && il.chars().all(|x| x == 'm') {
                    sec.toks.push(Tok::Elapsed('m', il.len()));
                    sec.has_date = true;
                } else if !il.is_empty() && il.chars().all(|x| x == 's') {
                    sec.toks.push(Tok::Elapsed('s', il.len()));
                    sec.has_date = true;
                } else if let Some(op_end) = inner.find(|x: char| x.is_ascii_digit() || x == '-' || x == '.') {
                    let op = inner[..op_end].trim().to_string();
                    if let Ok(v) = inner[op_end..].trim().parse::<f64>() {
                        if matches!(op.as_str(), "<" | ">" | "=" | "<=" | ">=" | "<>") {
                            sec.cond = Some((op, v));
                        }
                    }
                }
                continue;
            }
            '0' | '#' | '?' => sec.toks.push(Tok::Digit(c)),
            '.' => {
                // ss.00 fractional seconds.
                if sec.has_date && chars.get(i + 1) == Some(&'0') {
                    let mut n = 0;
                    while chars.get(i + 1 + n) == Some(&'0') {
                        n += 1;
                    }
                    sec.toks.push(Tok::Date(format!(".{}", "0".repeat(n))));
                    i += 1 + n;
                    continue;
                }
                sec.toks.push(Tok::Dot)
            }
            ',' => sec.toks.push(Tok::Comma),
            '%' => sec.toks.push(Tok::Percent),
            '/' => {
                let digits_before = sec.toks.iter().any(|t| matches!(t, Tok::Digit(_)));
                if digits_before && !sec.has_date {
                    sec.toks.push(Tok::Slash)
                } else {
                    lit(&mut sec.toks, "/")
                }
            }
            '@' => sec.toks.push(Tok::At),
            'E' | 'e' if matches!(chars.get(i + 1), Some('+') | Some('-')) && sec.toks.iter().any(|t| matches!(t, Tok::Digit(_))) => {
                sec.toks.push(Tok::Exp(chars[i + 1] == '+'));
                i += 2;
                continue;
            }
            _ if src[byte_index(&chars, i)..].to_ascii_lowercase().starts_with("general") => {
                sec.toks.push(Tok::General);
                i += 7;
                continue;
            }
            _ if src[byte_index(&chars, i)..].to_ascii_uppercase().starts_with("AM/PM") => {
                sec.toks.push(Tok::Date("ampm".into()));
                sec.has_date = true;
                i += 5;
                continue;
            }
            _ if src[byte_index(&chars, i)..].to_ascii_uppercase().starts_with("A/P") => {
                sec.toks.push(Tok::Date("a/p".into()));
                sec.has_date = true;
                i += 3;
                continue;
            }
            _ if matches!(lower, 'y' | 'm' | 'd' | 'h' | 's' | 'a' | 'e' | 'g') || lower == 'b' && matches!(chars.get(i + 1), Some('b' | 'B' | '1' | '2')) => {
                // b1 / b2 choose a calendar; bb… is the Buddhist year.
                if lower == 'b' && matches!(chars[i + 1], '1' | '2') {
                    i += 2;
                    continue;
                }
                let mut n = 0;
                while chars.get(i + n).map(|x| x.to_ascii_lowercase()) == Some(lower) {
                    n += 1;
                }
                if lower == 'a' && n < 3 {
                    lit(&mut sec.toks, &chars[i..i + n].iter().collect::<String>());
                } else {
                    sec.toks.push(Tok::Date(lower.to_string().repeat(n)));
                    sec.has_date = true;
                }
                i += n;
                continue;
            }
            _ => lit(&mut sec.toks, &c.to_string()),
        }
        i += 1;
    }
    // "m" next to hours / seconds means minutes.
    let n = sec.toks.len();
    for k in 0..n {
        let is_m = matches!(&sec.toks[k], Tok::Date(s) if s == "m" || s == "mm");
        if !is_m {
            continue;
        }
        let prev = sec.toks[..k].iter().rev().find_map(|t| match t {
            Tok::Date(s) if !s.starts_with('.') => Some(s.clone()),
            Tok::Elapsed(ch, _) => Some(ch.to_string()),
            _ => None,
        });
        let next = sec.toks[k + 1..].iter().find_map(|t| match t {
            Tok::Date(s) if !s.starts_with('.') => Some(s.clone()),
            _ => None,
        });
        let minute = prev.is_some_and(|p| p.starts_with('h')) || next.is_some_and(|x| x.starts_with('s'));
        if minute {
            if let Tok::Date(s) = &mut sec.toks[k] {
                *s = if s == "m" { "M".into() } else { "MM".into() };
            }
        }
    }
    sec
}

fn byte_index(chars: &[char], i: usize) -> usize {
    chars[..i].iter().map(|c| c.len_utf8()).sum()
}

fn cond_holds(cond: &(String, f64), v: f64) -> bool {
    let (op, x) = cond;
    match op.as_str() {
        "<" => v < *x,
        ">" => v > *x,
        "=" => v == *x,
        "<=" => v <= *x,
        ">=" => v >= *x,
        "<>" => v != *x,
        _ => false,
    }
}

/// Formats a value with a format code.
pub fn format(v: &Value, code: &str) -> Formatted {
    let code = if code.is_empty() { "General" } else { code };
    match v {
        Value::Empty => done(String::new(), None),
        Value::Num(n) => format_number(*n, code),
        Value::Str(s) => format_text(&crate::value::display_text(s), code),
        Value::Bool(b) => done(if *b { "TRUE" } else { "FALSE" }.into(), None),
        Value::Err(e) => done(e.text().into(), None),
    }
}

pub fn format_text(s: &str, code: &str) -> Formatted {
    if code == "General" {
        return done(s.to_string(), None);
    }
    let raw = split_sections(code);
    let pick = if raw.len() >= 4 {
        Some(&raw[3])
    } else if raw.len() == 1 && raw[0].contains('@') {
        Some(&raw[0])
    } else {
        None
    };
    match pick {
        Some(src) => {
            let sec = parse_section(src);
            let mut out = String::new();
            for t in &sec.toks {
                match t {
                    Tok::At => out.push_str(s),
                    Tok::Lit(l) => out.push_str(l),
                    _ => {}
                }
            }
            done(out, sec.color)
        }
        None => done(s.to_string(), None),
    }
}

thread_local! {
    /// The codes read lately: the cells of a big sheet share a few.
    static READ: std::cell::RefCell<std::collections::HashMap<String, std::rc::Rc<Vec<Section>>>> = std::cell::RefCell::default();
}

/// The sections of a code, read once.
fn sections(code: &str) -> std::rc::Rc<Vec<Section>> {
    READ.with(|read| {
        let mut read = read.borrow_mut();
        if let Some(known) = read.get(code) {
            return known.clone();
        }
        if read.len() >= 512 {
            read.clear();
        }
        let new = std::rc::Rc::new(split_sections(code).iter().map(|s| parse_section(s)).collect::<Vec<Section>>());
        read.insert(code.to_string(), new.clone());
        new
    })
}

pub fn format_number(n: f64, code: &str) -> Formatted {
    if !n.is_finite() {
        return done(ErrKind::Num.text().into(), None);
    }
    let secs = sections(code);
    // Text-only section list: numbers show in General.
    let mut negate_shown = false;
    let has_cond = secs.iter().any(|s| s.cond.is_some());
    let idx = if has_cond {
        let mut pick = None;
        for (i, s) in secs.iter().enumerate().take(3) {
            if let Some(c) = &s.cond {
                if cond_holds(c, n) {
                    pick = Some(i);
                    break;
                }
            } else if pick.is_none() && i > 0 {
                pick = Some(i);
                break;
            }
        }
        let i = pick.unwrap_or(secs.len().min(3) - 1);
        // A section reached by condition shows the sign unless its own condition is "<".
        let c = secs[i].cond.clone();
        negate_shown = n < 0.0 && !matches!(c, Some((ref op, _)) if op == "<" || op == "<=");
        i
    } else if n < 0.0 && secs.len() >= 2 {
        1
    } else if n == 0.0 && secs.len() >= 3 {
        2
    } else {
        negate_shown = n < 0.0;
        0
    };
    let sec = &secs[idx];
    let value = if (idx > 0 && !has_cond) || negate_shown { n.abs() } else { n };
    let neg_sign = negate_shown || (idx == 0 && n < 0.0 && !has_cond);
    let text = render(value.abs(), neg_sign && value != 0.0, sec);
    done(native_digits(text, value.abs(), sec), sec.color)
}

/// [DBNum1]General: the number in words of the locale; with placeholders: its digits in the locale's signs.
fn native_digits(text: String, v: f64, sec: &Section) -> String {
    use crate::cjknum;
    if sec.dbnum == 0 {
        return text;
    }
    let lang = cjknum::lang_of(sec.lcid).unwrap_or(cjknum::Lang::Ko);
    let words = sec.toks.iter().any(|t| matches!(t, Tok::General));
    let whole = general(v.trunc());
    if words && v < 1e16 && text.contains(&whole) {
        let mut said = cjknum::spell(v.trunc() as u64, sec.dbnum, lang);
        let shown = general(v);
        if let Some((_, f)) = shown.split_once('.') {
            said.push('.');
            said.push_str(&cjknum::digits(f, sec.dbnum, lang));
        }
        return text.replacen(&shown, &said, 1);
    }
    cjknum::digits(&text, sec.dbnum, lang)
}

/// [Color1] … [Color56] of the older palette.
fn palette(n: usize) -> Option<&'static str> {
    static ALL: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    let all = ALL.get_or_init(|| (8..64).map(|i| format!("#{}", crate::io::xlsx::indexed_color(i).unwrap_or("000000").to_lowercase())).collect());
    all.get(n.wrapping_sub(1)).map(String::as_str)
}

/// Month and day names of the languages other than English and Korean: months, short months, days, short days.
fn names_of(lcid: u32) -> Option<[&'static str; 4]> {
    Some(match lcid & 0x3FF {
        0x07 => ["Januar Februar März April Mai Juni Juli August September Oktober November Dezember", "Jan Feb Mrz Apr Mai Jun Jul Aug Sep Okt Nov Dez", "Sonntag Montag Dienstag Mittwoch Donnerstag Freitag Samstag", "So Mo Di Mi Do Fr Sa"],
        0x0C => ["janvier février mars avril mai juin juillet août septembre octobre novembre décembre", "janv. févr. mars avr. mai juin juil. août sept. oct. nov. déc.", "dimanche lundi mardi mercredi jeudi vendredi samedi", "dim. lun. mar. mer. jeu. ven. sam."],
        0x0A => ["enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre", "ene feb mar abr may jun jul ago sep oct nov dic", "domingo lunes martes miércoles jueves viernes sábado", "do. lu. ma. mi. ju. vi. sá."],
        0x10 => ["gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre", "gen feb mar apr mag giu lug ago set ott nov dic", "domenica lunedì martedì mercoledì giovedì venerdì sabato", "dom lun mar mer gio ven sab"],
        0x16 => ["janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro", "jan fev mar abr mai jun jul ago set out nov dez", "domingo segunda-feira terça-feira quarta-feira quinta-feira sexta-feira sábado", "dom seg ter qua qui sex sáb"],
        0x19 => ["Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь", "янв фев мар апр май июн июл авг сен окт ноя дек", "воскресенье понедельник вторник среда четверг пятница суббота", "Вс Пн Вт Ср Чт Пт Сб"],
        0x13 => ["januari februari maart april mei juni juli augustus september oktober november december", "jan feb mrt apr mei jun jul aug sep okt nov dec", "zondag maandag dinsdag woensdag donderdag vrijdag zaterdag", "zo ma di wo do vr za"],
        0x15 => ["styczeń luty marzec kwiecień maj czerwiec lipiec sierpień wrzesień październik listopad grudzień", "sty lut mar kwi maj cze lip sie wrz paź lis gru", "niedziela poniedziałek wtorek środa czwartek piątek sobota", "N Pn Wt Śr Cz Pt So"],
        0x1F => ["Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık", "Oca Şub Mar Nis May Haz Tem Ağu Eyl Eki Kas Ara", "Pazar Pazartesi Salı Çarşamba Perşembe Cuma Cumartesi", "Paz Pzt Sal Çar Per Cum Cmt"],
        0x11 => ["1月 2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月", "1 2 3 4 5 6 7 8 9 10 11 12", "日曜日 月曜日 火曜日 水曜日 木曜日 金曜日 土曜日", "日 月 火 水 木 金 土"],
        0x04 => ["一月 二月 三月 四月 五月 六月 七月 八月 九月 十月 十一月 十二月", "1月 2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月", "星期日 星期一 星期二 星期三 星期四 星期五 星期六", "周日 周一 周二 周三 周四 周五 周六"],
        _ => return None,
    })
}

fn nth(list: &str, i: usize) -> String {
    list.split(' ').nth(i).unwrap_or("").to_string()
}

/// The Japanese era of a day: its letter, short and long names, and the year in it.
fn era(v: f64) -> Option<(&'static str, &'static str, &'static str, i64)> {
    let (y, _, _) = dates::ymd(v);
    [((2019, 5, 1), "R", "令", "令和"), ((1989, 1, 8), "H", "平", "平成"), ((1926, 12, 25), "S", "昭", "昭和"), ((1912, 7, 30), "T", "大", "大正"), ((1868, 1, 1), "M", "明", "明治")]
        .into_iter()
        .find(|((a, b, c), ..)| dates::serial(*a, *b, *c).is_none_or(|s| v >= s))
        .map(|((a, ..), l, s, n)| (l, s, n, y - a + 1))
}

/// The number a format shows, where it shows fewer decimals than the value has.
pub fn as_shown(n: f64, code: &str) -> f64 {
    let raw = split_sections(code);
    let i = if n < 0.0 && raw.len() >= 2 { 1 } else if n == 0.0 && raw.len() >= 3 { 2 } else { 0 };
    let t = parse_section(&raw[i]);
    if t.has_date || !t.toks.iter().any(|t| matches!(t, Tok::Digit(_))) || t.toks.iter().any(|t| matches!(t, Tok::Slash | Tok::Exp(_) | Tok::General)) {
        return n;
    }
    let dot = t.toks.iter().position(|t| matches!(t, Tok::Dot));
    let mut places = dot.map_or(0, |d| t.toks[d..].iter().filter(|t| matches!(t, Tok::Digit(_))).count()) as i32;
    places += 2 * t.toks.iter().filter(|t| matches!(t, Tok::Percent)).count() as i32;
    let last = t.toks.iter().rposition(|t| matches!(t, Tok::Digit(_))).unwrap_or(0);
    places -= 3 * t.toks[last + 1..].iter().take_while(|t| matches!(t, Tok::Comma)).count() as i32;
    let m = 10f64.powi(places);
    let x = round15(n * m).abs().round() * n.signum();
    if places >= 0 { x / m } else { x * 10f64.powi(-places) }
}

/// General: up to 11 characters, scientific when too wide.
pub fn general(n: f64) -> String {
    if n == 0.0 {
        return "0".into();
    }
    let a = n.abs();
    if a.fract() == 0.0 && a < 1e11 {
        return format!("{}", n as i64);
    }
    if !(1e-9..1e11).contains(&a) {
        return sci(n, 5, true);
    }
    let int_digits = if a >= 1.0 { (a.log10().floor() as i32) + 1 } else { 1 };
    let decimals = (10 - int_digits).max(0) as usize;
    let s = fixed_dec(n, decimals);
    let s = trim_zeros(&s);
    if s == "0" || s == "-0" {
        return sci(n, 5, true);
    }
    s
}

/// Fixed decimals with rounding half away from zero.
fn fixed_dec(v: f64, decimals: usize) -> String {
    let m = 10f64.powi(decimals.min(300) as i32);
    let scaled = round15(v * m);
    let r = if scaled.abs() < 1e15 { scaled.round() / m } else { v };
    format!("{:.*}", decimals, r)
}

fn trim_zeros(s: &str) -> String {
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s.to_string()
    }
}

fn sci(n: f64, decimals: usize, trim: bool) -> String {
    let s = format!("{:.*e}", decimals, n);
    let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
    let m = if trim { trim_zeros(m) } else { m.to_string() };
    let e: i32 = e.parse().unwrap_or(0);
    format!("{}E{}{:02}", m, if e < 0 { '-' } else { '+' }, e.abs())
}

fn render(v: f64, neg: bool, sec: &Section) -> String {
    let toks = &sec.toks;
    if toks.is_empty() {
        return if neg { "-".into() } else { String::new() };
    }
    if sec.has_date {
        let mut s = render_date(v, sec);
        if neg {
            s.insert(0, '-');
        }
        return s;
    }
    if toks.iter().any(|t| matches!(t, Tok::General)) {
        let mut out = String::new();
        if neg {
            out.push('-');
        }
        for t in toks {
            match t {
                Tok::General => out.push_str(&general(v)),
                Tok::Lit(l) => out.push_str(l),
                _ => {}
            }
        }
        return out;
    }
    if !toks.iter().any(|t| matches!(t, Tok::Digit(_))) {
        // Literal-only section (e.g. "-" or "zero").
        let mut out = String::new();
        for t in toks {
            match t {
                Tok::Lit(l) => out.push_str(l),
                Tok::Percent => out.push('%'),
                Tok::At => out.push_str(&general(v)),
                _ => {}
            }
        }
        return out;
    }
    if toks.iter().any(|t| matches!(t, Tok::Slash)) {
        return render_fraction(v, neg, toks);
    }
    let mut v = v;
    let percents = toks.iter().filter(|t| matches!(t, Tok::Percent)).count();
    for _ in 0..percents {
        v *= 100.0;
    }
    // Trailing commas after the last integer digit scale by 1000.
    let last_digit = toks.iter().rposition(|t| matches!(t, Tok::Digit(_))).unwrap();
    let dot = toks.iter().position(|t| matches!(t, Tok::Dot));
    let exp = toks.iter().position(|t| matches!(t, Tok::Exp(_)));
    let int_end = dot.or(exp).unwrap_or(toks.len());
    let last_int_digit = toks[..int_end].iter().rposition(|t| matches!(t, Tok::Digit(_)));
    // Commas right after the last digit placeholder (integer or fraction part) scale by 1000.
    let mut scale_commas = 0;
    {
        let mut k = last_digit + 1;
        while k < toks.len() && matches!(toks[k], Tok::Comma) {
            scale_commas += 1;
            k += 1;
        }
    }
    if scale_commas == 0 {
        if let Some(lid) = last_int_digit {
            let mut k = lid + 1;
            while k < toks.len() && matches!(toks[k], Tok::Comma) {
                scale_commas += 1;
                k += 1;
            }
            if k < toks.len() && matches!(toks[k], Tok::Digit(_)) {
                scale_commas = 0;
            }
        }
    }
    for _ in 0..scale_commas {
        v /= 1000.0;
    }
    let first_int_digit = toks[..int_end].iter().position(|t| matches!(t, Tok::Digit(_)));
    let grouping = match (first_int_digit, last_int_digit) {
        (Some(a), Some(b)) => toks[a..b].iter().any(|t| matches!(t, Tok::Comma)),
        _ => false,
    };
    let int_ph: Vec<(usize, char)> =
        toks[..int_end].iter().enumerate().filter_map(|(i, t)| if let Tok::Digit(d) = t { Some((i, *d)) } else { None }).collect();
    let frac_end = exp.unwrap_or(toks.len());
    let frac_ph: Vec<(usize, char)> = match dot {
        Some(d) => toks[d + 1..frac_end]
            .iter()
            .enumerate()
            .filter_map(|(i, t)| if let Tok::Digit(c) = t { Some((d + 1 + i, *c)) } else { None })
            .collect(),
        None => Vec::new(),
    };
    let mut exponent_text = String::new();
    if let Some(e) = exp {
        let exp_ph: Vec<char> = toks[e + 1..].iter().filter_map(|t| if let Tok::Digit(c) = t { Some(*c) } else { None }).collect();
        let step = int_ph.len().max(1) as i32;
        let mut e10 = if v == 0.0 { 0 } else { v.log10().floor() as i32 };
        // Engineering-style "##0.0E+0": exponent a multiple of the integer digits.
        if step > 1 {
            e10 = e10.div_euclid(step) * step;
        } else {
            e10 -= int_ph.len() as i32 - 1;
        }
        let mut m = v / 10f64.powi(e10);
        let rounded = (m * 10f64.powi(frac_ph.len() as i32)).round() / 10f64.powi(frac_ph.len() as i32);
        if step == 1 && rounded >= 10f64.powi(int_ph.len() as i32) {
            e10 += 1;
            m = v / 10f64.powi(e10);
        } else {
            m = rounded;
        }
        v = m;
        let plus = matches!(toks[e], Tok::Exp(true));
        let sign = if e10 < 0 {
            "-"
        } else if plus {
            "+"
        } else {
            ""
        };
        let digits = format!("{:0width$}", e10.abs(), width = exp_ph.iter().filter(|c| **c == '0').count().max(1));
        exponent_text = format!("E{sign}{digits}");
    }
    let decimals = frac_ph.len();
    let fixed = fixed_dec(v, decimals);
    let (int_str, frac_str) = fixed.split_once('.').unwrap_or((&fixed, ""));
    let int_str = if int_str == "0" { "" } else { int_str };
    // Fraction digits: '#' drops trailing zeros, '?' turns them into spaces.
    let mut frac_chars: Vec<String> = frac_str.chars().map(|c| c.to_string()).collect();
    for k in (0..frac_ph.len()).rev() {
        if frac_chars.get(k).map(|s| s.as_str()) != Some("0") {
            break;
        }
        match frac_ph[k].1 {
            '#' => frac_chars[k] = String::new(),
            '?' => frac_chars[k] = " ".into(),
            _ => break,
        }
    }
    // Integer digits, right-aligned to the placeholders.
    let digits: Vec<char> = int_str.chars().collect();
    let n_ph = int_ph.len();
    let literal_inside = match (first_int_digit, last_int_digit) {
        (Some(a), Some(b)) => toks[a..b].iter().any(|t| matches!(t, Tok::Lit(_))),
        _ => false,
    };
    let mut int_out: Vec<String> = vec![String::new(); n_ph];
    if n_ph > 0 {
        let len = digits.len();
        for (k, (_, ph)) in int_ph.iter().enumerate() {
            let pos = len as i64 - n_ph as i64 + k as i64;
            if k == 0 && pos > 0 {
                int_out[k] = digits[..=pos as usize].iter().collect();
            } else if pos >= 0 {
                int_out[k] = digits[pos as usize].to_string();
            } else {
                int_out[k] = match ph {
                    '0' => "0".into(),
                    '?' => " ".into(),
                    _ => String::new(),
                };
            }
        }
        if grouping && !literal_inside {
            let whole: String = int_out.concat();
            int_out = vec![String::new(); n_ph];
            int_out[0] = group(&whole);
        }
    }
    let mut out = String::new();
    if neg {
        out.push('-');
    }
    let mut int_k = 0;
    let mut frac_k = 0;
    for (i, t) in toks.iter().enumerate() {
        match t {
            Tok::Digit(_) => {
                if i < int_end {
                    out.push_str(&int_out[int_k]);
                    int_k += 1;
                } else if exp.is_none_or(|e| i < e) {
                    out.push_str(frac_chars.get(frac_k).map(|s| s.as_str()).unwrap_or("0"));
                    frac_k += 1;
                }
            }
            Tok::Dot => out.push('.'),
            Tok::Percent => out.push('%'),
            Tok::Lit(l) => out.push_str(l),
            Tok::Exp(_) => out.push_str(&exponent_text),
            Tok::At => out.push_str(&general(v)),
            Tok::Comma
                if literal_inside && i < int_end && first_int_digit.is_some_and(|a| i > a) && last_int_digit.is_some_and(|b| i < b) => {
                    // Grouping inside literal-split digits is dropped.
                }
            _ => {}
        }
    }
    // "-0" after rounding to nothing.
    if neg && !out[1..].chars().any(|c| c.is_ascii_digit() && c != '0') {
        out.remove(0);
    }
    out
}

fn group(digits: &str) -> String {
    let lead: String = digits.chars().take_while(|c| !c.is_ascii_digit()).collect();
    let body: Vec<char> = digits.chars().skip(lead.chars().count()).collect();
    let mut out = lead;
    for (i, c) in body.iter().enumerate() {
        if i > 0 && (body.len() - i).is_multiple_of(3) && c.is_ascii_digit() {
            out.push(',');
        }
        out.push(*c);
    }
    out
}

fn render_fraction(v: f64, neg: bool, toks: &[Tok]) -> String {
    let slash = toks.iter().position(|t| matches!(t, Tok::Slash)).unwrap();
    // Denominator: digits after the slash, or a fixed number literal.
    let mut den_ph = 0usize;
    let mut fixed_den: Option<u64> = None;
    let mut k = slash + 1;
    let mut den_text = String::new();
    while k < toks.len() {
        match &toks[k] {
            Tok::Digit(c) => {
                den_ph += 1;
                den_text.push(*c);
            }
            Tok::Lit(l) if l.chars().all(|c| c.is_ascii_digit()) => den_text.push_str(l),
            _ => break,
        }
        k += 1;
    }
    if den_text.chars().all(|c| c.is_ascii_digit()) && !den_text.is_empty() && !den_text.contains(['#', '?']) {
        fixed_den = den_text.parse().ok();
    }
    let den_end = k;
    // Numerator placeholders: the digit run right before the slash; whole part before that.
    let mut num_start = slash;
    while num_start > 0 && matches!(toks[num_start - 1], Tok::Digit(_)) {
        num_start -= 1;
    }
    let has_whole = toks[..num_start].iter().any(|t| matches!(t, Tok::Digit(_)));
    let whole = if has_whole { v.trunc() } else { 0.0 };
    let frac = v - whole;
    let (mut num, den) = match fixed_den {
        Some(d) => ((frac * d as f64).round() as u64, d.max(1)),
        None => best_fraction(frac, 10u64.pow(den_ph.max(1) as u32) - 1),
    };
    let mut whole = whole as u64;
    if num == den && has_whole {
        whole += 1;
        num = 0;
    }
    let mut out = String::new();
    if neg {
        out.push('-');
    }
    let whole_toks = &toks[..num_start];
    for t in whole_toks {
        match t {
            Tok::Digit(_) => {}
            Tok::Lit(l)
                if (whole > 0 || num == 0 || !has_whole) => {
                    out.push_str(l)
                }
            _ => {}
        }
    }
    if has_whole {
        // Insert the whole number before the trailing literal (usually a space).
        let lits: String = whole_toks
            .iter()
            .rev()
            .take_while(|t| matches!(t, Tok::Lit(_)))
            .map(|t| if let Tok::Lit(l) = t { l.clone() } else { String::new() })
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let base_len = out.len() - if whole > 0 || num == 0 { lits.len() } else { 0 };
        let whole_text = if whole > 0 || num == 0 { whole.to_string() } else { String::new() };
        out.insert_str(base_len, &whole_text);
        if num == 0 {
            return out.trim_end().to_string();
        }
        if whole == 0 {
            // No whole part shown: keep alignment simple.
        }
    }
    let width = den_ph.max(1);
    out.push_str(&format!("{:>width$}/{:<width$}", num, den, width = if fixed_den.is_some() { 1 } else { width }));
    for t in &toks[den_end..] {
        if let Tok::Lit(l) = t {
            out.push_str(l)
        }
    }
    out.trim_end().to_string()
}

/// Closest fraction with a bounded denominator (Stern–Brocot).
fn best_fraction(x: f64, max_den: u64) -> (u64, u64) {
    if x <= 0.0 {
        return (0, 1);
    }
    let (mut a, mut b, mut c, mut d) = (0u64, 1u64, 1u64, 1u64);
    let mut best = (0u64, 1u64);
    let mut best_err = x;
    loop {
        let num = a + c;
        let den = b + d;
        if den > max_den {
            break;
        }
        let m = num as f64 / den as f64;
        let err = (m - x).abs();
        if err < best_err {
            best = (num, den);
            best_err = err;
        }
        if err < 1e-12 {
            break;
        }
        if m < x {
            a = num;
            b = den;
        } else {
            c = num;
            d = den;
        }
    }
    if (1.0 - x).abs() < best_err {
        return (1, 1);
    }
    best
}

fn render_date(v: f64, sec: &Section) -> String {
    let toks = &sec.toks;
    // Rounding to the shown precision of seconds.
    let sub = toks.iter().find_map(|t| if let Tok::Date(s) = t { s.strip_prefix('.').map(|z| z.len()) } else { None }).unwrap_or(0);
    let unit = 86400.0 * 10f64.powi(sub as i32);
    let v = (v * unit).round() / unit;
    let (y, mo, d) = dates::ymd(v);
    let (h, mi, s, ms) = dates::hms(v);
    let ampm = toks.iter().any(|t| matches!(t, Tok::Date(s) if s == "ampm" || s == "a/p"));
    let wd = (dates::weekday(v) - 1) as usize;
    let mut out = String::new();
    for t in toks {
        match t {
            Tok::Lit(l) => out.push_str(l),
            Tok::Dot => out.push('.'),
            Tok::Comma => out.push(','),
            Tok::Percent => out.push('%'),
            Tok::Digit(c) => out.push(*c),
            Tok::Slash => out.push('/'),
            Tok::Elapsed(ch, n) => {
                let total_s = (v * 86400.0).round() as i64;
                let val = match ch {
                    'h' => total_s / 3600,
                    'm' => total_s / 60,
                    _ => total_s,
                };
                out.push_str(&format!("{:0width$}", val, width = *n));
            }
            Tok::Date(code) => {
                let names = names_of(sec.lcid);
                let japan = sec.lcid & 0x3FF == 0x11 || matches!(sec.calendar, 3);
                // The years of other calendars: Thai (7), Dangun (5), the one of 1911 (4).
                let y = y + match sec.calendar {
                    7 => 543,
                    5 => 2333,
                    4 => -1911,
                    _ => 0,
                };
                if let Some(n) = &names {
                    let (m, d) = ((mo - 1) as usize, wd);
                    let word = match code.as_str() {
                        "mmm" => Some(nth(n[1], m)),
                        "mmmm" => Some(nth(n[0], m)),
                        "ddd" | "aaa" => Some(nth(n[3], d)),
                        "dddd" | "aaaa" => Some(nth(n[2], d)),
                        "ampm" if japan => Some(if h < 12 { "午前" } else { "午後" }.into()),
                        "ampm" if sec.lcid & 0x3FF == 4 => Some(if h < 12 { "上午" } else { "下午" }.into()),
                        _ => None,
                    };
                    if let Some(w) = word {
                        out.push_str(&w);
                        continue;
                    }
                }
                if code.starts_with(['g', 'e', 'b']) {
                    let e = if japan { era(v) } else { None };
                    match (code.as_str(), e) {
                        ("g", Some(e)) => out.push_str(e.0),
                        ("gg", Some(e)) => out.push_str(e.1),
                        (c, Some(e)) if c.starts_with('g') => out.push_str(e.2),
                        ("e", Some(e)) => out.push_str(&e.3.to_string()),
                        (c, Some(e)) if c.starts_with('e') => out.push_str(&format!("{:02}", e.3)),
                        (c, None) if c.starts_with('g') => {}
                        (c, _) if c.starts_with('b') => out.push_str(&if c.len() <= 2 { format!("{:02}", (y + 543).rem_euclid(100)) } else { format!("{}", y + 543) }),
                        _ => out.push_str(&format!("{y:04}")),
                    }
                    continue;
                }
                let s_ = match code.as_str() {
                    "yy" | "y" => format!("{:02}", y.rem_euclid(100)),
                    "yyy" | "yyyy" => format!("{y:04}"),
                    c if c.starts_with('y') => format!("{y:04}"),
                    "m" => mo.to_string(),
                    "mm" => format!("{mo:02}"),
                    "mmm" => {
                        if sec.korean {
                            format!("{mo}월")
                        } else {
                            MONTHS[(mo - 1) as usize][..3].to_string()
                        }
                    }
                    "mmmmm" => MONTHS[(mo - 1) as usize][..1].to_string(),
                    c if c.starts_with("mmmm") => {
                        if sec.korean {
                            format!("{mo}월")
                        } else {
                            MONTHS[(mo - 1) as usize].to_string()
                        }
                    }
                    "M" => {
                        if toks.iter().any(|t| matches!(t, Tok::Elapsed('h', _))) {
                            format!("{:02}", mi)
                        } else {
                            mi.to_string()
                        }
                    }
                    "MM" => format!("{mi:02}"),
                    "d" => d.to_string(),
                    "dd" => format!("{d:02}"),
                    "ddd" => {
                        if sec.korean {
                            DAYS_KO[wd].to_string()
                        } else {
                            DAYS[wd][..3].to_string()
                        }
                    }
                    c if c.starts_with("dddd") => {
                        if sec.korean {
                            format!("{}요일", DAYS_KO[wd])
                        } else {
                            DAYS[wd].to_string()
                        }
                    }
                    "aaa" => DAYS_KO[wd].to_string(),
                    c if c.starts_with("aaaa") => format!("{}요일", DAYS_KO[wd]),
                    "h" => {
                        let hh = if ampm { (h + 11) % 12 + 1 } else { h };
                        hh.to_string()
                    }
                    c if c.starts_with('h') => {
                        let hh = if ampm { (h + 11) % 12 + 1 } else { h };
                        format!("{hh:02}")
                    }
                    "s" => s.to_string(),
                    c if c.starts_with('s') => format!("{s:02}"),
                    "ampm" => {
                        if sec.korean {
                            if h < 12 { "오전" } else { "오후" }.to_string()
                        } else {
                            if h < 12 { "AM" } else { "PM" }.to_string()
                        }
                    }
                    "a/p" => if h < 12 { "A" } else { "P" }.to_string(),
                    c if c.starts_with('.') => {
                        let n = c.len() - 1;
                        let frac = format!("{:03}", ms);
                        format!(".{}", &frac[..n.min(3)])
                    }
                    _ => String::new(),
                };
                out.push_str(&s_);
            }
            _ => {}
        }
    }
    out
}

/// True when a format code shows dates or times.
pub fn is_date_format(code: &str) -> bool {
    let first = split_sections(code).into_iter().next().unwrap_or_default();
    parse_section(&first).has_date
}

// ───────────────────────── input parsing

/// What a typed text becomes.
#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    Num(f64, Option<String>),
    Bool(bool),
    Err(ErrKind),
    Text(String),
}

fn parse_plain(s: &str) -> Option<(f64, bool, usize)> {
    // Returns (value, had thousands separators, decimals).
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let (sign, body) = match s.as_bytes()[0] {
        b'-' => (-1.0, &s[1..]),
        b'+' => (1.0, &s[1..]),
        _ => (1.0, s),
    };
    if body.is_empty() {
        return None;
    }
    let (mantissa, exp) = match body.find(['e', 'E']) {
        Some(p) => (&body[..p], Some(&body[p + 1..])),
        None => (body, None),
    };
    let (int, frac) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    if int.is_empty() && frac.is_empty() {
        return None;
    }
    let mut commas = false;
    if int.contains(',') {
        let groups: Vec<&str> = int.split(',').collect();
        if groups[0].is_empty() || groups[0].len() > 3 || groups[1..].iter().any(|g| g.len() != 3) {
            return None;
        }
        commas = true;
    }
    let digits: String = int.chars().filter(|c| *c != ',').collect();
    if !digits.chars().all(|c| c.is_ascii_digit()) || !frac.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let mut text = format!("{}.{}", if digits.is_empty() { "0" } else { &digits }, if frac.is_empty() { "0" } else { frac });
    if let Some(e) = exp {
        let ok = !e.is_empty() && e.trim_start_matches(['+', '-']).chars().all(|c| c.is_ascii_digit()) && !e.trim_start_matches(['+', '-']).is_empty();
        if !ok {
            return None;
        }
        text.push('e');
        text.push_str(e);
    }
    let v: f64 = text.parse().ok()?;
    Some((sign * v, commas, frac.len()))
}

fn parse_time(s: &str) -> Option<(f64, String)> {
    let mut t = s.trim().to_string();
    let mut pm: Option<bool> = None;
    let mut korean = false;
    let upper = t.to_uppercase();
    for (suffix, is_pm) in [(" PM", true), (" AM", false), ("PM", true), ("AM", false), (" P", true), (" A", false)] {
        if upper.ends_with(suffix) {
            pm = Some(is_pm);
            t.truncate(t.len() - suffix.len());
            break;
        }
    }
    if pm.is_none() {
        for (prefix, is_pm) in [("오전", false), ("오후", true)] {
            if let Some(rest) = t.trim().strip_prefix(prefix) {
                pm = Some(is_pm);
                korean = true;
                t = rest.trim().to_string();
                break;
            }
        }
    }
    let parts: Vec<&str> = t.trim().split(':').collect();
    if parts.len() < 2 || parts.len() > 3 || parts.iter().any(|p| p.is_empty()) {
        return None;
    }
    let h: f64 = parts[0].parse().ok().filter(|_| parts[0].chars().all(|c| c.is_ascii_digit()))?;
    let m: f64 = parts[1].parse().ok().filter(|_| parts[1].chars().all(|c| c.is_ascii_digit()))?;
    let sec: f64 = if parts.len() == 3 { parts[2].parse().ok()? } else { 0.0 };
    if m >= 60.0 || sec >= 60.0 {
        return None;
    }
    let mut h = h;
    if let Some(p) = pm {
        if !(1.0..=12.0).contains(&h) {
            return None;
        }
        if h == 12.0 {
            h = 0.0;
        }
        if p {
            h += 12.0;
        }
    }
    let fmt = match (pm.is_some(), parts.len() == 3, korean) {
        (true, _, true) => "[$-412]AM/PM h:mm",
        (true, true, _) => "h:mm:ss AM/PM",
        (true, false, _) => "h:mm AM/PM",
        (false, true, _) => "h:mm:ss",
        (false, false, _) => "h:mm",
    };
    Some((dates::time(h, m, sec), fmt.into()))
}

fn valid_date(y: i64, m: i64, d: i64) -> Option<f64> {
    if !(1..=12).contains(&m) || d < 1 || d > dates::days_in_month(y, m) || !(1900..=9999).contains(&y) {
        return None;
    }
    dates::serial(y, m, d)
}

fn num_part(s: &str) -> Option<i64> {
    let s = s.trim();
    if s.is_empty() || s.len() > 4 || !s.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

/// "2026-12-18", "2026/12/18", "2026.12.18", "12/18/2026", "2026년 12월 18일", "12/18" (this year).
fn parse_date(s: &str, this_year: i64) -> Option<(f64, String)> {
    let t = s.trim();
    // Korean: 2026년 12월 18일
    if t.contains('년') || t.contains('월') {
        let cleaned: String = t.replace(['년', '월'], " ").replace('일', " ");
        let parts: Vec<&str> = cleaned.split_whitespace().collect();
        if parts.len() == 3 {
            let (y, m, d) = (num_part(parts[0])?, num_part(parts[1])?, num_part(parts[2])?);
            return valid_date(y, m, d).map(|v| (v, "yyyy\"년\" m\"월\" d\"일\"".into()));
        }
        if parts.len() == 2 && t.contains('년') {
            let (y, m) = (num_part(parts[0])?, num_part(parts[1])?);
            return valid_date(y, m, 1).map(|v| (v, "yyyy\"년\" m\"월\"".into()));
        }
        if parts.len() == 2 {
            let (m, d) = (num_part(parts[0])?, num_part(parts[1])?);
            return valid_date(this_year, m, d).map(|v| (v, "m\"월\" d\"일\"".into()));
        }
        return None;
    }
    let t = t.trim_end_matches('.');
    for sep in ['-', '/', '.'] {
        let parts: Vec<&str> = t.split(sep).map(|p| p.trim()).collect();
        if parts.len() == 3 {
            let (a, b, c) = (num_part(parts[0])?, num_part(parts[1])?, num_part(parts[2])?);
            if parts[0].len() == 4 {
                let fmt = match sep {
                    '-' => "yyyy-mm-dd",
                    '/' => "yyyy/mm/dd",
                    _ => "yyyy.mm.dd",
                };
                return valid_date(a, b, c).map(|v| (v, fmt.into()));
            }
            if parts[2].len() == 4 && sep == '/' {
                return valid_date(c, a, b).map(|v| (v, "m/d/yyyy".into()));
            }
            if parts[2].len() == 4 && sep == '.' {
                return valid_date(c, b, a).map(|v| (v, "dd.mm.yyyy".into()));
            }
            if parts[0].len() == 2 && sep == '-' {
                return valid_date(2000 + a, b, c).map(|v| (v, "yy-mm-dd".into()));
            }
            return None;
        }
        if parts.len() == 2 && sep != '.' {
            let (a, b) = (num_part(parts[0])?, num_part(parts[1])?);
            if parts[0].len() == 4 {
                return valid_date(a, b, 1).map(|v| (v, "yyyy-mm".into()));
            }
            if parts[0].len() <= 2 && parts[1].len() <= 2 {
                return valid_date(this_year, a, b).map(|v| (v, "m\"월\" d\"일\"".into()));
            }
        }
    }
    None
}

/// Parses typed input into a value and, when it implies one, a number format.
pub fn parse_input(s: &str, this_year: i64) -> Parsed {
    let t = s.trim();
    if t.is_empty() {
        return Parsed::Text(s.to_string());
    }
    match t.to_ascii_uppercase().as_str() {
        "TRUE" => return Parsed::Bool(true),
        "FALSE" => return Parsed::Bool(false),
        _ => {}
    }
    if let Some(e) = ErrKind::parse(t) {
        return Parsed::Err(e);
    }
    if let Some(v) = parse_number_text(t, this_year) {
        return Parsed::Num(v.0, v.1);
    }
    Parsed::Text(s.to_string())
}

/// A number written as text (with its implied format), as VALUE() and typed input read it.
pub fn parse_number_text(t: &str, this_year: i64) -> Option<(f64, Option<String>)> {
    let t = t.trim();
    if t.is_empty() {
        return None;
    }
    if let Some((v, commas, dec)) = parse_plain(t) {
        let fmt = if commas {
            Some(if dec > 0 { "#,##0.00".to_string() } else { "#,##0".to_string() })
        } else if t.contains(['e', 'E']) {
            Some("0.00E+00".to_string())
        } else {
            None
        };
        return Some((v, fmt));
    }
    // (1,234) negative.
    if t.starts_with('(') && t.ends_with(')') {
        if let Some((v, f)) = parse_number_text(&t[1..t.len() - 1], this_year) {
            if v >= 0.0 {
                return Some((-v, f));
            }
        }
    }
    if let Some(body) = t.strip_suffix('%') {
        let (v, commas, dec) = parse_plain(body)?;
        let fmt = if dec > 0 { "0.00%" } else { "0%" };
        let _ = commas;
        return Some((v / 100.0, Some(fmt.into())));
    }
    // Currency.
    let (neg, body) = match t.strip_prefix('-') {
        Some(r) => (true, r.trim()),
        None => (false, t),
    };
    for (sym, fmt0, fmt2) in [
        ("₩", "[$₩-412]#,##0", "[$₩-412]#,##0.00"),
        ("￦", "[$₩-412]#,##0", "[$₩-412]#,##0.00"),
        ("$", "$#,##0", "$#,##0.00"),
        ("€", "[$€-x-euro2] #,##0", "[$€-x-euro2] #,##0.00"),
        ("£", "[$£-809]#,##0", "[$£-809]#,##0.00"),
        ("¥", "[$¥-411]#,##0", "[$¥-411]#,##0"),
    ] {
        if let Some(rest) = body.strip_prefix(sym) {
            let (v, _, dec) = parse_plain(rest.trim())?;
            let v = if neg { -v } else { v };
            return Some((v, Some(if dec > 0 { fmt2 } else { fmt0 }.into())));
        }
    }
    if let Some(rest) = body.strip_suffix('원') {
        let (v, _, _) = parse_plain(rest.trim())?;
        return Some((if neg { -v } else { v }, Some("#,##0\"원\"".into())));
    }
    // Mixed fraction "1 1/2".
    if let Some((whole, frac)) = t.split_once(' ') {
        if let (Ok(w), Some((n, d))) = (whole.parse::<i64>(), frac.split_once('/')) {
            if let (Ok(n), Ok(d)) = (n.parse::<i64>(), d.parse::<i64>()) {
                if d > 0 && n >= 0 {
                    let v = w.abs() as f64 + n as f64 / d as f64;
                    return Some((if w < 0 { -v } else { v }, Some("# ?/?".into())));
                }
            }
        }
    }
    // Date + time.
    if let Some((date_part, time_part)) = t.split_once(' ') {
        if let (Some((d, df)), Some((tm, tf))) = (parse_date(date_part, this_year), parse_time(time_part)) {
            let tf = if tf.contains("AM/PM") { "h:mm AM/PM" } else { "h:mm" };
            return Some((d + tm, Some(format!("{df} {tf}"))));
        }
    }
    if let Some((v, f)) = parse_time(t) {
        return Some((v, Some(f)));
    }
    if let Some((v, f)) = parse_date(t, this_year) {
        return Some((v, Some(f)));
    }
    None
}

/// The text of a value in the General format (used where no format applies).
pub fn display_general(v: &Value) -> String {
    match v {
        Value::Num(n) => general(*n),
        other => other.plain_text(),
    }
}

/// Plain number text for editing (full precision, no format).
pub fn edit_text(n: f64) -> String {
    num_text(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(n: f64, code: &str) -> String {
        format_number(n, code).text
    }

    #[test]
    fn fills_colours_and_native_digits() {
        let x = format_number(5.0, "_-₩* #,##0_-");
        assert_eq!((x.text.as_str(), x.fill), (" ₩5 ", Some((2, ' '))));
        let x = format_text("ab", "@*.");
        assert_eq!((x.text.as_str(), x.fill), ("ab", Some((2, '.'))));
        assert_eq!(format_number(5.0, "[Color3]0").color, Some("#ff0000"));
        assert_eq!(format_number(5.0, "[Color46]0").color, Some("#ff6600"));
        assert_eq!(f(1234.0, "[DBNum4][$-412]General"), "일천이백삼십사");
        assert_eq!(f(1234.0, "[DBNum1][$-412]General"), "一千二百三十四");
        assert_eq!(f(1234.0, "[DBNum1][$-411]General"), "千二百三十四");
        assert_eq!(f(120.0, "[DBNum1][$-412]0"), "一二零");
    }

    #[test]
    fn dates_of_other_places() {
        let d = dates::serial(2026, 3, 5).unwrap();
        assert_eq!(f(d, "[$-407]dddd, d. mmmm yyyy"), "Donnerstag, 5. März 2026");
        assert_eq!(f(d, "[$-411]ggge\"年\"m\"月\"d\"日\""), "令和8年3月5日");
        assert_eq!(f(dates::serial(1989, 1, 7).unwrap(), "[$-411]ge.m.d"), "S64.1.7");
        assert_eq!(f(d, "[$-1070000]d/mm/yyyy"), "5/03/2569");
        assert_eq!(f(d, "bbbb"), "2569");
        assert_eq!(f(d, "[$-804]yyyy mmmm dddd"), "2026 三月 星期四");
        assert_eq!(f(d, "e-mm"), "2026-03");
        assert_eq!(f(d, "dddd"), "Thursday");
    }

    #[test]
    fn numbers() {
        assert_eq!(f(1234.567, "General"), "1234.567");
        assert_eq!(f(1.0 / 3.0, "General"), "0.333333333");
        assert_eq!(f(123456789012.0, "General"), "1.23457E+11");
        assert_eq!(f(1234.567, "0.00"), "1234.57");
        assert_eq!(f(1234.567, "#,##0"), "1,235");
        assert_eq!(f(1234567.891, "#,##0.00"), "1,234,567.89");
        assert_eq!(f(-1234.5, "#,##0;[Red]-#,##0"), "-1,235");
        assert_eq!(format_number(-1234.5, "#,##0;[Red]-#,##0").color, Some("#ff0000"));
        assert_eq!(f(-5.0, "0;(0)"), "(5)");
        assert_eq!(f(0.0, "0;-0;\"zero\""), "zero");
        assert_eq!(f(0.256, "0%"), "26%");
        assert_eq!(f(0.256, "0.0%"), "25.6%");
        assert_eq!(f(0.5, "#.00"), ".50");
        assert_eq!(f(0.5, "0.##"), "0.5");
        assert_eq!(f(5.0, "0.##"), "5.");
        assert_eq!(f(12345.0, "[$₩-412]#,##0"), "₩12,345");
        assert_eq!(f(3.5, "$#,##0.00"), "$3.50");
        assert_eq!(f(1234567.0, "#,##0,"), "1,235");
        assert_eq!(f(1234567.0, "0.0,,\"M\""), "1.2M");
        assert_eq!(f(12345.678, "0.00E+00"), "1.23E+04");
        assert_eq!(f(0.000123, "0.0E+0"), "1.2E-4");
        assert_eq!(f(1.5, "# ?/?"), "1 1/2");
        assert_eq!(f(0.75, "?/4"), "3/4");
        assert_eq!(f(2.0, "# ?/?"), "2");
        assert_eq!(f(1234567.0, "000-0000"), "123-4567");
        assert_eq!(f(5.0, "000"), "005");
        assert_eq!(f(50.0, "[>100]\"big\";[<=100]\"small\""), "small");
        assert_eq!(f(-3.0, "0"), "-3");
        assert_eq!(f(-0.001, "0.00"), "0.00");
        assert_eq!(f(12.0, "0\"개\""), "12개");
    }

    #[test]
    fn dates_and_times() {
        let d = dates::serial(2026, 12, 18).unwrap();
        assert_eq!(f(d, "yyyy-mm-dd"), "2026-12-18");
        assert_eq!(f(d, "yyyy\"년\" m\"월\" d\"일\""), "2026년 12월 18일");
        assert_eq!(f(d, "m/d/yy"), "12/18/26");
        assert_eq!(f(d, "dddd, mmmm d"), "Friday, December 18");
        assert_eq!(f(d, "ddd mmm"), "Fri Dec");
        assert_eq!(f(d, "aaaa"), "금요일");
        assert_eq!(f(d + 0.6047, "h:mm"), "14:30");
        assert_eq!(f(d + 0.6047, "h:mm AM/PM"), "2:30 PM");
        assert_eq!(f(d + 0.6047, "[$-412]AM/PM h:mm"), "오후 2:30");
        assert_eq!(f(1.25, "[h]:mm"), "30:00");
        assert_eq!(f(d + 0.5, "yyyy-mm-dd hh:mm:ss"), "2026-12-18 12:00:00");
        assert_eq!(f(0.000011574, "mm:ss.0"), "00:01.0");
        assert!(is_date_format("yyyy-mm-dd"));
        assert!(!is_date_format("#,##0"));
    }

    #[test]
    fn text_sections() {
        assert_eq!(format_text("abc", "@").text, "abc");
        assert_eq!(format_text("abc", "0;0;0;\"[\"@\"]\"").text, "[abc]");
        assert_eq!(format_text("abc", "0.00").text, "abc");
    }

    #[test]
    fn input() {
        assert_eq!(parse_input("12", 2026), Parsed::Num(12.0, None));
        assert_eq!(parse_input("1,234", 2026), Parsed::Num(1234.0, Some("#,##0".into())));
        assert_eq!(parse_input("50%", 2026), Parsed::Num(0.5, Some("0%".into())));
        assert_eq!(parse_input("₩1,200", 2026), Parsed::Num(1200.0, Some("[$₩-412]#,##0".into())));
        assert_eq!(parse_input("$3.5", 2026), Parsed::Num(3.5, Some("$#,##0.00".into())));
        assert_eq!(parse_input("2026-12-18", 2026), Parsed::Num(46374.0, Some("yyyy-mm-dd".into())));
        assert_eq!(parse_input("12/18/2026", 2026), Parsed::Num(46374.0, Some("m/d/yyyy".into())));
        assert_eq!(parse_input("2026.12.18", 2026), Parsed::Num(46374.0, Some("yyyy.mm.dd".into())));
        assert_eq!(parse_input("2026년 12월 18일", 2026), Parsed::Num(46374.0, Some("yyyy\"년\" m\"월\" d\"일\"".into())));
        match parse_input("14:30", 2026) {
            Parsed::Num(v, Some(f)) => {
                assert!((v - 14.5 / 24.0).abs() < 1e-9);
                assert_eq!(f, "h:mm");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(parse_input("TRUE", 2026), Parsed::Bool(true));
        assert_eq!(parse_input("#N/A", 2026), Parsed::Err(ErrKind::NA));
        assert_eq!(parse_input("1,23", 2026), Parsed::Text("1,23".into()));
        assert_eq!(parse_input("abc", 2026), Parsed::Text("abc".into()));
        assert_eq!(parse_input("1e3", 2026), Parsed::Num(1000.0, Some("0.00E+00".into())));
        assert_eq!(parse_input("(1,234)", 2026), Parsed::Num(-1234.0, Some("#,##0".into())));
        assert_eq!(parse_input("2026-13-01", 2026), Parsed::Text("2026-13-01".into()));
    }
}
