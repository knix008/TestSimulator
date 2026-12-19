//! Text and web functions: REGEXTEST, REGEXEXTRACT, REGEXREPLACE, ASC, DBCS, BAHTTEXT, ENCODEURL,
//! FILTERXML, WEBSERVICE and IMAGE.
//!
//! WEBSERVICE is #VALUE! here: the core never reaches the network. The page asks, gets the answer and gives it
//! to the cell (eval/extra.rs). IMAGE returns a picture value (see
//! `value::image_value`): the cell shows the picture, and everything that reads the cell as text gets
//! the alternative text.

use super::{to_num, to_str, Arr, Ctx, V};
use crate::formula::Expr;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &["ASC", "BAHTTEXT", "DBCS", "ENCODEURL", "FILTERXML", "IMAGE", "REGEXEXTRACT", "REGEXREPLACE", "REGEXTEST", "WEBSERVICE"];

type R<T> = Result<T, ErrKind>;

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    let (min, max) = match name {
        "REGEXTEST" => (2, 3),
        "REGEXEXTRACT" => (2, 4),
        "REGEXREPLACE" => (3, 5),
        "FILTERXML" => (2, 2),
        "IMAGE" => (1, 5),
        _ => (1, 1),
    };
    if args.len() < min || args.len() > max {
        return Some(V::Err(ErrKind::Value));
    }
    let text = |r: R<String>| match r {
        Ok(s) => V::Str(s),
        Err(e) => V::Err(e),
    };
    Some(match name {
        "WEBSERVICE" => match ctx.scalar(&args[0]) {
            V::Err(e) => V::Err(e),
            v => to_str(&v).and_then(|u| super::extra::ask("web", u.trim())).map_or_else(V::Err, V::Str),
        },
        "ASC" => ctx.lift_args(args, &|a| text(to_str(&a[0]).map(|s| asc(&s)))),
        "DBCS" => ctx.lift_args(args, &|a| text(to_str(&a[0]).map(|s| dbcs(&s)))),
        "ENCODEURL" => ctx.lift_args(args, &|a| text(to_str(&a[0]).map(|s| encode_url(&s)))),
        "BAHTTEXT" => ctx.lift_args(args, &|a| text(to_num(&a[0]).map(baht_text))),
        "REGEXTEST" => ctx.lift_args(args, &|a| match (|| -> R<bool> { Ok(regex(&to_str(&a[1])?, case_flag(a.get(2))?)?.is_match(&to_str(&a[0])?)) })() {
            Ok(b) => V::Bool(b),
            Err(e) => V::Err(e),
        }),
        "REGEXREPLACE" => ctx.lift_args(args, &|a| text(regex_replace(a))),
        "REGEXEXTRACT" => {
            // The text may be an array; the return mode decides the shape of one result.
            let t = ctx.val(&args[0]);
            let rest: Vec<V> = args[1..].iter().map(|e| ctx.scalar(e)).collect();
            match t {
                V::Arr(a) => {
                    let data = a.data.iter().map(|v| first_of(regex_extract(v, &rest))).collect();
                    V::arr(Arr::new(a.rows, a.cols, data))
                }
                v => regex_extract(&v, &rest),
            }
        }
        "FILTERXML" => {
            let xml = ctx.scalar(&args[0]);
            let path = ctx.scalar(&args[1]);
            filter_xml(&xml, &path).unwrap_or_else(V::Err)
        }
        _ => image(ctx, args).unwrap_or_else(V::Err),
    })
}

fn first_of(v: V) -> V {
    match v {
        V::Arr(a) => a.data.first().cloned().unwrap_or(V::Err(ErrKind::NA)),
        v => v,
    }
}

// ───────────────────────── regular expressions

fn case_flag(v: Option<&V>) -> R<bool> {
    match v {
        None | Some(V::Empty) => Ok(false),
        Some(v) => match to_num(v)?.trunc() as i64 {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(ErrKind::Value),
        },
    }
}

fn regex(pat: &str, insensitive: bool) -> R<regex_lite::Regex> {
    regex_lite::RegexBuilder::new(pat).case_insensitive(insensitive).build().map_err(|_| ErrKind::Value)
}

fn regex_replace(a: &[V]) -> R<String> {
    let s = to_str(&a[0])?;
    let re = regex(&to_str(&a[1])?, case_flag(a.get(4))?)?;
    let rep = to_str(&a[2])?;
    let occ = match a.get(3) {
        None | Some(V::Empty) => 0,
        Some(v) => to_num(v)?.trunc() as i64,
    };
    if occ == 0 {
        return Ok(re.replace_all(&s, rep.as_str()).into_owned());
    }
    let caps: Vec<regex_lite::Captures> = re.captures_iter(&s).collect();
    let idx = if occ > 0 { occ as usize - 1 } else { match caps.len().checked_sub(occ.unsigned_abs() as usize) { Some(i) => i, None => return Ok(s) } };
    let Some(c) = caps.get(idx) else { return Ok(s) };
    let m = c.get(0).unwrap();
    let mut out = String::new();
    c.expand(&rep, &mut out);
    Ok(format!("{}{}{}", &s[..m.start()], out, &s[m.end()..]))
}

fn regex_extract(t: &V, rest: &[V]) -> V {
    (|| -> R<V> {
        let s = to_str(t)?;
        let re = regex(&to_str(&rest[0])?, case_flag(rest.get(2))?)?;
        let mode = match rest.get(1) {
            None | Some(V::Empty) => 0,
            Some(v) => to_num(v)?.trunc() as i64,
        };
        match mode {
            0 => re.find(&s).map(|m| V::Str(m.as_str().to_string())).ok_or(ErrKind::NA),
            1 => {
                let all: Vec<V> = re.find_iter(&s).map(|m| V::Str(m.as_str().to_string())).collect();
                if all.is_empty() {
                    Err(ErrKind::NA)
                } else if all.len() == 1 {
                    Ok(all[0].clone())
                } else {
                    Ok(V::arr(Arr::column(all)))
                }
            }
            2 => {
                let c = re.captures(&s).ok_or(ErrKind::NA)?;
                let groups: Vec<V> = (1..c.len()).map(|i| V::Str(c.get(i).map(|m| m.as_str()).unwrap_or("").to_string())).collect();
                if groups.is_empty() {
                    Ok(V::Str(c.get(0).unwrap().as_str().to_string()))
                } else {
                    Ok(V::arr(Arr::row_of(groups)))
                }
            }
            _ => Err(ErrKind::Value),
        }
    })()
    .unwrap_or_else(V::Err)
}

// ───────────────────────── full-width and half-width characters

const HALF_KANA: &str = "｡｢｣､･ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝﾞﾟ";
const FULL_KANA: &str = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜";
const VOICED: &str = "ガギグゲゴザジズゼゾダヂヅデドバビブベボ";
const SEMI_VOICED: &str = "パピプペポ";

/// Full-width (double-byte) letters, digits, symbols and katakana become half-width.
pub(crate) fn asc(s: &str) -> String {
    let half: Vec<char> = HALF_KANA.chars().collect();
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        let u = c as u32;
        if (0xFF01..=0xFF5E).contains(&u) {
            out.push(char::from_u32(u - 0xFEE0).unwrap_or(c));
        } else if c == '\u{3000}' {
            out.push(' ');
        } else if let Some(i) = FULL_KANA.chars().position(|k| k == c) {
            out.push(half[i]);
        } else if VOICED.contains(c) {
            asc_base(&mut out, &half, u - 1, 'ﾞ');
        } else if SEMI_VOICED.contains(c) {
            asc_base(&mut out, &half, u - 2, 'ﾟ');
        } else if c == 'ヴ' {
            out.push_str("ｳﾞ");
        } else {
            out.push(c);
        }
    }
    out
}

fn asc_base(out: &mut String, half: &[char], base: u32, mark: char) {
    let b = char::from_u32(base).unwrap_or(' ');
    match FULL_KANA.chars().position(|k| k == b) {
        Some(i) => out.push(half[i]),
        None => out.push(b),
    }
    out.push(mark);
}

/// Half-width (single-byte) characters become full-width; a half-width voiced mark joins its kana.
pub(crate) fn dbcs(s: &str) -> String {
    let full: Vec<char> = FULL_KANA.chars().collect();
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len() * 3);
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let u = c as u32;
        if (0x21..=0x7E).contains(&u) {
            out.push(char::from_u32(u + 0xFEE0).unwrap_or(c));
        } else if c == ' ' {
            out.push('\u{3000}');
        } else if let Some(k) = HALF_KANA.chars().position(|h| h == c) {
            let f = full[k];
            let next = chars.get(i + 1).copied();
            let joined = match next {
                Some('ﾞ') if f == 'ウ' => Some('ヴ'),
                Some('ﾞ') => char::from_u32(f as u32 + 1).filter(|v| VOICED.contains(*v)),
                Some('ﾟ') => char::from_u32(f as u32 + 2).filter(|v| SEMI_VOICED.contains(*v)),
                _ => None,
            };
            match joined {
                Some(j) => {
                    out.push(j);
                    i += 1;
                }
                None => out.push(f),
            }
        } else {
            out.push(c);
        }
        i += 1;
    }
    out
}

// ───────────────────────── URL encoding

pub(crate) fn encode_url(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ───────────────────────── Thai baht text

const THAI_DIGITS: [&str; 10] = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
const THAI_UNITS: [&str; 6] = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];

/// Reads a whole number in Thai words; `more` says that larger digits come before it.
pub(super) fn thai_number(n: u64, more: bool) -> String {
    if n >= 1_000_000 {
        let hi = thai_number(n / 1_000_000, more);
        let lo = n % 1_000_000;
        return format!("{hi}ล้าน{}", if lo > 0 { thai_number(lo, true) } else { String::new() });
    }
    let digits: Vec<u64> = n.to_string().bytes().map(|b| (b - b'0') as u64).collect();
    let len = digits.len();
    let mut out = String::new();
    for (i, &d) in digits.iter().enumerate() {
        let place = len - 1 - i;
        if d == 0 {
            continue;
        }
        match (place, d) {
            (1, 1) => out.push_str("สิบ"),
            (1, 2) => out.push_str("ยี่สิบ"),
            (0, 1) if more || n > 9 => out.push_str("เอ็ด"),
            _ => {
                out.push_str(THAI_DIGITS[d as usize]);
                out.push_str(THAI_UNITS[place]);
            }
        }
    }
    out
}

pub(crate) fn baht_text(x: f64) -> String {
    let neg = x < 0.0;
    let cents = (x.abs() * 100.0).round() as u64;
    let (baht, satang) = (cents / 100, cents % 100);
    let mut out = String::new();
    if neg && cents > 0 {
        out.push_str("ลบ");
    }
    if baht > 0 {
        out.push_str(&thai_number(baht, false));
        out.push_str("บาท");
    }
    if satang == 0 {
        if baht == 0 {
            out.push_str("ศูนย์บาท");
        }
        out.push_str("ถ้วน");
    } else {
        out.push_str(&thai_number(satang, false));
        out.push_str("สตางค์");
    }
    out
}

// ───────────────────────── FILTERXML

#[derive(Debug, Default)]
struct Node {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<usize>,
    text: String,
    parent: Option<usize>,
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(j) = rest.find(';') else { break };
        let ent = &rest[1..j];
        let c = match ent {
            "lt" => Some('<'),
            "gt" => Some('>'),
            "amp" => Some('&'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ if ent.starts_with("#x") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match c {
            Some(c) => {
                out.push(c);
                rest = &rest[j + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// A small, forgiving XML reader: elements, attributes, text, comments, CDATA.
fn parse_xml(s: &str) -> R<Vec<Node>> {
    let mut nodes = vec![Node { name: String::new(), ..Default::default() }];
    let mut stack = vec![0usize];
    let mut i = 0;
    let b = s.as_bytes();
    while i < b.len() {
        if b[i] == b'<' {
            let rest = &s[i..];
            if rest.starts_with("<!--") {
                i += rest.find("-->").ok_or(ErrKind::Value)? + 3;
            } else if rest.starts_with("<![CDATA[") {
                let end = rest.find("]]>").ok_or(ErrKind::Value)?;
                let top = *stack.last().unwrap();
                nodes[top].text.push_str(&rest[9..end]);
                i += end + 3;
            } else if rest.starts_with("<?") || rest.starts_with("<!") {
                i += rest.find('>').ok_or(ErrKind::Value)? + 1;
            } else if let Some(r) = rest.strip_prefix("</") {
                let end = r.find('>').ok_or(ErrKind::Value)?;
                let name = r[..end].trim();
                let top = stack.pop().ok_or(ErrKind::Value)?;
                if top == 0 || nodes[top].name != name {
                    return Err(ErrKind::Value);
                }
                i += end + 3;
            } else {
                let end = rest.find('>').ok_or(ErrKind::Value)?;
                let mut tag = &rest[1..end];
                let empty = tag.ends_with('/');
                if empty {
                    tag = &tag[..tag.len() - 1];
                }
                let name_end = tag.find(|c: char| c.is_whitespace()).unwrap_or(tag.len());
                let name = tag[..name_end].to_string();
                if name.is_empty() {
                    return Err(ErrKind::Value);
                }
                let mut attrs = Vec::new();
                let mut a = tag[name_end..].trim();
                while !a.is_empty() {
                    let eq = a.find('=').ok_or(ErrKind::Value)?;
                    let key = a[..eq].trim().to_string();
                    let v = a[eq + 1..].trim_start();
                    let q = v.chars().next().ok_or(ErrKind::Value)?;
                    if q != '"' && q != '\'' {
                        return Err(ErrKind::Value);
                    }
                    let close = v[1..].find(q).ok_or(ErrKind::Value)?;
                    attrs.push((key, unescape(&v[1..1 + close])));
                    a = v[close + 2..].trim_start();
                }
                let parent = *stack.last().unwrap();
                nodes.push(Node { name, attrs, parent: Some(parent), ..Default::default() });
                let id = nodes.len() - 1;
                nodes[parent].children.push(id);
                if !empty {
                    stack.push(id);
                }
                i += end + 1;
            }
        } else {
            let next = s[i..].find('<').map(|k| i + k).unwrap_or(s.len());
            let top = *stack.last().unwrap();
            nodes[top].text.push_str(&unescape(&s[i..next]));
            i = next;
        }
    }
    if stack.len() != 1 || nodes[0].children.is_empty() {
        return Err(ErrKind::Value);
    }
    Ok(nodes)
}

fn all_text(nodes: &[Node], id: usize) -> String {
    let mut s = nodes[id].text.clone();
    for &c in &nodes[id].children {
        s.push_str(&all_text(nodes, c));
    }
    s
}

fn descendants(nodes: &[Node], id: usize, out: &mut Vec<usize>) {
    for &c in &nodes[id].children {
        out.push(c);
        descendants(nodes, c, out);
    }
}

#[derive(Clone)]
enum Item {
    Node(usize),
    Text(String),
}

/// Evaluates a path: `/a/b`, `//b`, `*`, `..`, `@attr`, `text()`, `[n]`, `[last()]`, `[@a='v']`,
/// `[child='v']` and `[child]`.
fn select(nodes: &[Node], path: &str) -> R<Vec<Item>> {
    let path = path.trim();
    if path.is_empty() {
        return Err(ErrKind::Value);
    }
    let mut cur = vec![Item::Node(0)];
    let mut rest = path;
    if !rest.starts_with('/') {
        rest = &path[0..];
        // Relative paths start from the document.
    }
    while !rest.is_empty() {
        let deep = rest.starts_with("//");
        rest = rest.trim_start_matches('/');
        if rest.is_empty() {
            break;
        }
        // One step up to the next '/' outside brackets.
        let mut depth = 0;
        let mut end = rest.len();
        for (k, ch) in rest.char_indices() {
            match ch {
                '[' => depth += 1,
                ']' => depth -= 1,
                '/' if depth == 0 => {
                    end = k;
                    break;
                }
                _ => {}
            }
        }
        let step = &rest[..end];
        rest = &rest[end..];
        let (test, preds) = match step.find('[') {
            Some(k) => (&step[..k], &step[k..]),
            None => (step, ""),
        };
        let mut next: Vec<Item> = Vec::new();
        for it in &cur {
            let Item::Node(id) = it else { continue };
            let mut pool = Vec::new();
            if deep {
                descendants(nodes, *id, &mut pool);
            } else {
                pool = nodes[*id].children.clone();
            }
            if test == ".." {
                if let Some(p) = nodes[*id].parent {
                    next.push(Item::Node(p));
                }
                continue;
            }
            if test == "." {
                next.push(Item::Node(*id));
                continue;
            }
            if test == "text()" {
                if deep {
                    let mut all = vec![*id];
                    descendants(nodes, *id, &mut all);
                    next.extend(all.into_iter().map(|n| Item::Text(nodes[n].text.clone())).filter(|t| matches!(t, Item::Text(s) if !s.trim().is_empty())));
                } else {
                    next.push(Item::Text(nodes[*id].text.clone()));
                }
                continue;
            }
            if let Some(a) = test.strip_prefix('@') {
                let owners = if deep { pool.clone() } else { vec![*id] };
                for o in owners {
                    for (k, v) in &nodes[o].attrs {
                        if a == "*" || k == a {
                            next.push(Item::Text(v.clone()));
                        }
                    }
                }
                continue;
            }
            let matched: Vec<usize> = pool.into_iter().filter(|&n| test == "*" || nodes[n].name == test).collect();
            let filtered = apply_preds(nodes, matched, preds)?;
            next.extend(filtered.into_iter().map(Item::Node));
        }
        cur = next;
    }
    Ok(cur)
}

fn apply_preds(nodes: &[Node], mut list: Vec<usize>, mut preds: &str) -> R<Vec<usize>> {
    while let Some(r) = preds.strip_prefix('[') {
        let end = r.find(']').ok_or(ErrKind::Value)?;
        let p = r[..end].trim();
        preds = &r[end + 1..];
        if p == "last()" {
            list = list.last().cloned().into_iter().collect();
        } else if let Ok(n) = p.parse::<usize>() {
            list = list.get(n.wrapping_sub(1)).cloned().into_iter().collect();
        } else if let Some((lhs, rhs)) = p.split_once('=') {
            let want = rhs.trim().trim_matches(|c| c == '\'' || c == '"').to_string();
            let lhs = lhs.trim();
            list.retain(|&n| match lhs.strip_prefix('@') {
                Some(a) => nodes[n].attrs.iter().any(|(k, v)| k == a && *v == want),
                None => nodes[n].children.iter().any(|&c| nodes[c].name == lhs && all_text(nodes, c).trim() == want),
            });
        } else if let Some(a) = p.strip_prefix('@') {
            list.retain(|&n| nodes[n].attrs.iter().any(|(k, _)| k == a));
        } else {
            list.retain(|&n| nodes[n].children.iter().any(|&c| nodes[c].name == p));
        }
    }
    Ok(list)
}

fn filter_xml(xml: &V, path: &V) -> R<V> {
    let xml = to_str(xml)?;
    let path = to_str(path)?;
    let nodes = parse_xml(&xml)?;
    let items = select(&nodes, &path)?;
    let vals: Vec<V> = items
        .into_iter()
        .map(|it| {
            let s = match it {
                Item::Node(n) => all_text(&nodes, n),
                Item::Text(s) => s,
            };
            match crate::numfmt::parse_number_text(s.trim(), 2000) {
                Some((n, _)) if !s.trim().is_empty() => V::Num(n),
                _ => V::Str(s),
            }
        })
        .collect();
    match vals.len() {
        0 => Err(ErrKind::Value),
        1 => Ok(vals.into_iter().next().unwrap()),
        _ => Ok(V::arr(Arr::column(vals))),
    }
}

// ───────────────────────── IMAGE

fn image(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let arg = |i: usize| -> V { args.get(i).map(|a| ctx.scalar(a)).unwrap_or(V::Empty) };
    let src = to_str(&arg(0))?;
    let lower = src.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("data:image/")) {
        return Err(ErrKind::Value);
    }
    let alt = match arg(1) {
        V::Empty => String::new(),
        v => to_str(&v)?,
    };
    let num = |v: V| -> R<Option<f64>> {
        match v {
            V::Empty => Ok(None),
            v => Ok(Some(to_num(&v)?)),
        }
    };
    let sizing = num(arg(2))?.unwrap_or(0.0).trunc();
    if !(0.0..=3.0).contains(&sizing) {
        return Err(ErrKind::Value);
    }
    let h = num(arg(3))?;
    let w = num(arg(4))?;
    if sizing == 3.0 && (h.is_none() && w.is_none()) {
        return Err(ErrKind::Value);
    }
    if h.is_some_and(|h| h <= 0.0) || w.is_some_and(|w| w <= 0.0) {
        return Err(ErrKind::Value);
    }
    Ok(V::Str(crate::value::image_value(&src, &alt, sizing as u8, h, w)))
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn s(wb: &crate::workbook::Workbook, f: &str, want: &str) {
        assert_eq!(eval(wb, f), Value::Str(want.into()), "{f}");
    }

    #[test]
    fn regex_functions() {
        let wb = doc(&[("A1", "Order 123 and 4567"), ("A2", "abc")]);
        assert_eq!(eval(&wb, "=REGEXTEST(A1,\"\\d{4}\")"), Value::Bool(true));
        assert_eq!(eval(&wb, "=REGEXTEST(A2,\"ABC\")"), Value::Bool(false));
        assert_eq!(eval(&wb, "=REGEXTEST(A2,\"ABC\",1)"), Value::Bool(true));
        s(&wb, "=REGEXEXTRACT(A1,\"\\d+\")", "123");
        assert_eq!(eval(&wb, "=ROWS(REGEXEXTRACT(A1,\"\\d+\",1))"), Value::Num(2.0));
        s(&wb, "=INDEX(REGEXEXTRACT(A1,\"\\d+\",1),2)", "4567");
        s(&wb, "=INDEX(REGEXEXTRACT(A1,\"(\\w+) (\\d+)\",2),1,2)", "123");
        assert_eq!(eval(&wb, "=REGEXEXTRACT(A2,\"\\d\")"), Value::Err(ErrKind::NA));
        s(&wb, "=REGEXREPLACE(A1,\"\\d+\",\"#\")", "Order # and #");
        s(&wb, "=REGEXREPLACE(A1,\"\\d+\",\"#\",2)", "Order 123 and #");
        s(&wb, "=REGEXREPLACE(A1,\"(\\d+)\",\"[$1]\",-2)", "Order [123] and 4567");
        assert_eq!(eval(&wb, "=REGEXTEST(A1,\"(\")"), Value::Err(ErrKind::Value));
    }

    #[test]
    fn text_conversions() {
        let wb = doc(&[]);
        s(&wb, "=ASC(\"ＡＢＣ１２３　ガパ\")", "ABC123 ｶﾞﾊﾟ");
        s(&wb, "=DBCS(\"AB 1ｶﾞﾊﾟｱ\")", "ＡＢ　１ガパア");
        s(&wb, "=ENCODEURL(\"a b/c?d=é\")", "a%20b%2Fc%3Fd%3D%C3%A9");
        s(&wb, "=BAHTTEXT(1234)", "หนึ่งพันสองร้อยสามสิบสี่บาทถ้วน");
        s(&wb, "=BAHTTEXT(21.5)", "ยี่สิบเอ็ดบาทห้าสิบสตางค์");
        s(&wb, "=BAHTTEXT(0)", "ศูนย์บาทถ้วน");
        s(&wb, "=BAHTTEXT(101)", "หนึ่งร้อยเอ็ดบาทถ้วน");
        s(&wb, "=BAHTTEXT(1000000)", "หนึ่งล้านบาทถ้วน");
        s(&wb, "=BAHTTEXT(0.25)", "ยี่สิบห้าสตางค์");
        assert_eq!(eval(&wb, "=WEBSERVICE(\"https://example.com\")"), Value::Err(ErrKind::Value));
    }

    #[test]
    fn filterxml() {
        let x = "<r><item id='1'><name>Pen</name><price>1.5</price></item><item id='2'><name>Ink &amp; Co</name><price>3</price></item></r>";
        let wb = doc(&[("A1", x)]);
        assert_eq!(eval(&wb, "=FILTERXML(A1,\"//price\")"), Value::Num(1.5));
        assert_eq!(eval(&wb, "=ROWS(FILTERXML(A1,\"//price\"))"), Value::Num(2.0));
        s(&wb, "=FILTERXML(A1,\"/r/item[2]/name\")", "Ink & Co");
        s(&wb, "=FILTERXML(A1,\"//item[@id='1']/name\")", "Pen");
        assert_eq!(eval(&wb, "=FILTERXML(A1,\"//item[name='Ink & Co']/@id\")"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=FILTERXML(A1,\"//nothing\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=FILTERXML(\"<a>\",\"//a\")"), Value::Err(ErrKind::Value));
    }

    #[test]
    fn image_value() {
        let wb = doc(&[]);
        match eval(&wb, "=IMAGE(\"https://example.com/a.png\",\"Logo\")") {
            Value::Str(s) => {
                let img = crate::value::image_parts(&s).expect("image");
                assert_eq!(img.src, "https://example.com/a.png");
                assert_eq!(img.alt, "Logo");
                assert_eq!(crate::value::display_text(&s), "Logo");
                // Text functions read the alternative text; a reference passes the picture on.
                let cell = doc(&[("A1", "=IMAGE(\"https://example.com/a.png\",\"Logo\")"), ("A2", "=A1")]);
                assert_eq!(eval(&cell, "=LEN(A1)"), Value::Num(4.0));
                assert_eq!(eval(&cell, "=A1&\"!\""), Value::Str("Logo!".into()));
                assert_eq!(eval(&cell, "=A2"), Value::Str(s));
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(eval(&wb, "=IMAGE(\"file:///c:/a.png\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=IMAGE(\"https://x/a.png\",,3)"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=IMAGE(\"https://x/a.png\",,9)"), Value::Err(ErrKind::Value));
    }
}
