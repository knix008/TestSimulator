//! Document information dictionary and outline.

use crate::annot::dest_page;
use crate::obj::{decode_text, text, Dict, Model, Obj};
use serde_json::{json, Map, Value};

const KEYS: [(&str, &str); 8] = [
    ("title", "Title"),
    ("author", "Author"),
    ("subject", "Subject"),
    ("keywords", "Keywords"),
    ("creator", "Creator"),
    ("producer", "Producer"),
    ("created", "CreationDate"),
    ("modified", "ModDate"),
];

/// "D:YYYYMMDDHHmmSSOHH'mm'" -> "YYYY-MM-DDTHH:mm:SS[+HH:mm|Z]" (best effort; unknown input is returned as is).
pub fn pdf_date_to_iso(s: &str) -> String {
    let t = s.trim().trim_start_matches("D:");
    let digits: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.len() < 4 {
        return s.to_string();
    }
    let part = |a: usize, b: usize, d: &str| digits.get(a..b).unwrap_or(d).to_string();
    let mut out = format!(
        "{}-{}-{}T{}:{}:{}",
        &digits[..4],
        part(4, 6, "01"),
        part(6, 8, "01"),
        part(8, 10, "00"),
        part(10, 12, "00"),
        part(12, 14, "00")
    );
    let rest = &t[digits.len()..];
    if let Some(sign) = rest.chars().next() {
        if sign == 'Z' {
            out.push('Z');
        } else if sign == '+' || sign == '-' {
            let z: String = rest[1..].chars().filter(|c| c.is_ascii_digit()).collect();
            if z.len() >= 2 {
                out += &format!("{sign}{}:{}", &z[..2], z.get(2..4).unwrap_or("00"));
            }
        }
    }
    out
}

/// ISO-like date (or an already formatted PDF date) -> PDF date string.
pub fn iso_to_pdf_date(s: &str) -> String {
    let s = s.trim();
    if s.starts_with("D:") {
        return s.to_string();
    }
    let (main, zone) = match s.find(['Z', '+']).or_else(|| s.rfind('-').filter(|&i| i > 10)) {
        Some(i) => (&s[..i], &s[i..]),
        None => (s, ""),
    };
    let digits: String = main.chars().filter(|c| c.is_ascii_digit()).collect();
    let mut out = format!("D:{}", &digits[..digits.len().min(14)]);
    if zone == "Z" {
        out.push('Z');
    } else if zone.len() > 1 {
        let z: String = zone[1..].chars().filter(|c| c.is_ascii_digit()).collect();
        if z.len() >= 2 {
            out += &format!("{}{}'{}'", &zone[..1], &z[..2], z.get(2..4).unwrap_or("00"));
        }
    }
    out
}

pub fn read(m: &Model) -> Value {
    let info = m.info.and_then(|i| m.dict(i));
    let mut out = Map::new();
    for (k, pk) in KEYS {
        let v = info
            .and_then(|d| d.get(pk))
            .and_then(|o| m.resolve(o).as_str_bytes())
            .map(decode_text)
            .unwrap_or_default();
        let v = if k == "created" || k == "modified" { if v.is_empty() { v } else { pdf_date_to_iso(&v) } } else { v };
        out.insert(k.into(), json!(v));
    }
    Value::Object(out)
}

pub fn set(m: &mut Model, meta: &Value) {
    let id = match m.info {
        Some(i) if m.dict(i).is_some() => i,
        _ => {
            let i = m.add(Dict::new());
            m.info = Some(i);
            i
        }
    };
    let Some(d) = m.dict_mut(id) else { return };
    for (k, pk) in KEYS {
        let Some(v) = meta.get(k) else { continue };
        match v.as_str() {
            Some("") | None => {
                d.remove(pk);
            }
            Some(s) if k == "created" || k == "modified" => d.set(pk, Obj::Str(iso_to_pdf_date(s).into_bytes())),
            Some(s) => d.set(pk, text(s)),
        }
    }
}

pub fn outline(m: &Model) -> Vec<Value> {
    let first = m
        .catalog()
        .and_then(|c| m.rdict(c.get("Outlines")?))
        .and_then(|o| o.get("First"))
        .and_then(|f| f.as_ref_id());
    let mut seen = std::collections::HashSet::new();
    items(m, first, &mut seen, 0)
}

fn items(m: &Model, mut cur: Option<u32>, seen: &mut std::collections::HashSet<u32>, depth: u32) -> Vec<Value> {
    let mut out = Vec::new();
    while let Some(id) = cur {
        if depth > 64 || !seen.insert(id) {
            break;
        }
        let Some(d) = m.dict(id) else { break };
        let title = d.get("Title").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
        let page = d
            .get("Dest")
            .and_then(|o| dest_page(m, o))
            .or_else(|| m.rdict(d.get("A")?).and_then(|a| a.get("D")).and_then(|o| dest_page(m, o)));
        let children = items(m, d.get("First").and_then(|f| f.as_ref_id()), seen, depth + 1);
        out.push(json!({ "title": title, "page": page, "children": children }));
        cur = d.get("Next").and_then(|n| n.as_ref_id());
    }
    out
}
