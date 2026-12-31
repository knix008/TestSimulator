//! BibTeX: reading entries, writing them tidily, and the fields each kind needs.
use crate::util::Places;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Entry { pub key: String, pub kind: String, pub fields: BTreeMap<String, String>, pub line: usize, pub from: usize, pub to: usize }

/// Kind, fields it must have, fields that are usual.
pub const KINDS: [(&str, &[&str], &[&str]); 12] = [
    ("article", &["author", "title", "journal", "year"], &["volume", "number", "pages", "doi"]),
    ("book", &["author", "title", "publisher", "year"], &["edition", "address", "isbn"]),
    ("inproceedings", &["author", "title", "booktitle", "year"], &["pages", "publisher", "doi"]),
    ("incollection", &["author", "title", "booktitle", "publisher", "year"], &["editor", "pages"]),
    ("phdthesis", &["author", "title", "school", "year"], &["address"]),
    ("mastersthesis", &["author", "title", "school", "year"], &["address"]),
    ("techreport", &["author", "title", "institution", "year"], &["number"]),
    ("online", &["title", "url"], &["author", "year", "urldate"]),
    ("misc", &["title"], &["author", "howpublished", "year", "url", "note"]),
    ("manual", &["title"], &["author", "organization", "year"]),
    ("proceedings", &["title", "year"], &["editor", "publisher"]),
    ("unpublished", &["author", "title", "note"], &["year"]),
];

pub fn parse(s: &str) -> Vec<Entry> {
    let b = s.as_bytes();
    let mut out = vec![]; let mut p = Places::new(s); let mut names: BTreeMap<String, String> = BTreeMap::new();
    let mut i = 0;
    while let Some(n) = s[i..].find('@') {
        let at = i + n;
        // (A line that begins with % is a comment.)
        if s[..at].rfind('\n').map_or(&s[..at], |l| &s[l + 1..at]).trim_start().starts_with('%') { i = at + 1; continue }
        let mut j = at + 1;
        while j < b.len() && b[j].is_ascii_alphanumeric() { j += 1 }
        let kind = s[at + 1..j].to_lowercase();
        while j < b.len() && b[j].is_ascii_whitespace() { j += 1 }
        if kind.is_empty() || j >= b.len() || !matches!(b[j], b'{' | b'(') { i = at + 1; continue }
        let end = close(s, j);
        let body = &s[j + 1..end.max(j + 1)];
        let to = (end + 1).min(s.len());
        i = to;
        if matches!(kind.as_str(), "comment" | "preamble") { continue }
        if kind == "string" { for (k, v) in fields(body, &names) { names.insert(k, v); } continue }
        let (key, rest) = body.split_once(',').unwrap_or((body, ""));
        let (from, line) = p.at(at);
        let (z, _) = p.at(to);
        out.push(Entry { key: key.trim().into(), kind, fields: fields(rest, &names), line, from, to: z });
    }
    out
}
fn close(s: &str, open: usize) -> usize {
    let b = s.as_bytes(); let mut deep = 0;
    for i in open..b.len() { match b[i] { b'\\' => {} b'{' | b'(' if deep > 0 && b[i] == b'{' || i == open => deep += 1, b'}' => { deep -= 1; if deep == 0 { return i } } b')' if deep == 1 && b[open] == b'(' => return i, _ => {} } }
    b.len()
}
fn fields(s: &str, names: &BTreeMap<String, String>) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new(); let c: Vec<char> = s.chars().collect(); let mut i = 0;
    while i < c.len() {
        while i < c.len() && (c[i].is_whitespace() || c[i] == ',') { i += 1 }
        let a = i;
        while i < c.len() && c[i] != '=' && c[i] != ',' { i += 1 }
        let name: String = c[a..i].iter().collect::<String>().trim().to_lowercase();
        if i >= c.len() || c[i] == ',' { continue }
        i += 1;
        let mut value = String::new();
        loop {
            while i < c.len() && c[i].is_whitespace() { i += 1 }
            if i >= c.len() { break }
            if c[i] == '{' || c[i] == '"' {
                let quote = c[i] == '"'; let mut deep = 0; let start = i + 1;
                if quote { i += 1 }
                while i < c.len() { match c[i] { '{' => deep += 1, '}' => { deep -= 1; if deep == 0 && !quote { break } } '"' if quote && deep == 0 => break, _ => {} } i += 1 }
                value.extend(&c[start.min(c.len())..i.min(c.len())]); i += 1;
            } else { let a = i; while i < c.len() && !matches!(c[i], ',' | '#') && !c[i].is_whitespace() { i += 1 } let w: String = c[a..i].iter().collect(); value.push_str(names.get(&w.to_lowercase()).unwrap_or(&w)) }
            while i < c.len() && c[i].is_whitespace() { i += 1 }
            if i < c.len() && c[i] == '#' { i += 1; continue }
            break;
        }
        while i < c.len() && c[i] != ',' { i += 1 }
        if !name.is_empty() { out.insert(name, value.split_whitespace().collect::<Vec<_>>().join(" ")); }
    }
    out
}

pub fn write(e: &Entry) -> String {
    let order = ["author", "editor", "title", "booktitle", "journal", "school", "institution", "publisher", "address", "edition", "volume", "number", "pages", "year", "month", "doi", "isbn", "url", "urldate", "howpublished", "note"];
    let mut keys: Vec<&String> = e.fields.keys().filter(|k| !e.fields[*k].is_empty()).collect();
    keys.sort_by_key(|k| order.iter().position(|o| o == k).unwrap_or(99));
    let wide = keys.iter().map(|k| k.len()).max().unwrap_or(0);
    let mut out = format!("@{}{{{},\n", e.kind, e.key);
    for k in keys { out += &format!("  {k:<wide$} = {{{}}},\n", e.fields[k]) }
    out + "}\n"
}
/// The whole file again: tidy entries, sorted when asked, comments between entries kept.
pub fn tidy(s: &str, sort: bool) -> String {
    let mut v = parse(s);
    let mut strings = String::new();
    for l in s.lines() { let t = l.trim_start().to_lowercase(); if t.starts_with("@string") || t.starts_with("%") { strings += l; strings.push('\n') } }
    if sort { v.sort_by_key(|e| e.key.to_lowercase()) }
    if !strings.is_empty() { strings.push('\n') }
    strings + &v.iter().map(write).collect::<Vec<_>>().join("\n")
}
/// A key from the author, the year and the first long word of the title.
pub fn key(fields: &BTreeMap<String, String>, taken: &[String]) -> String {
    let get = |k: &str| fields.get(k).map(String::as_str).unwrap_or("");
    let first = get("author").split(" and ").next().unwrap_or("");
    let name = if first.contains(',') { first.split(',').next().unwrap_or("") } else { first.split_whitespace().last().unwrap_or("") };
    let word = get("title").split(|c: char| !c.is_alphanumeric()).find(|w| w.chars().count() > 3 || !w.is_ascii() && w.chars().count() > 1).unwrap_or("");
    let base: String = format!("{name}{}{word}", get("year")).chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let base = if base.is_empty() { "source".to_string() } else { base };
    let mut k = base.clone(); let mut n = b'a';
    while taken.contains(&k) && n <= b'z' { k = format!("{base}{}", n as char); n += 1 }
    k
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn entries_are_read_and_written() {
        let s = "@string{ACM = {A. C. M.}}\n% @book{no,}\n@Article{knuth84,\n author = \"Donald {E.} Knuth\", title={Literate {Programming}},\n year=1984, publisher = acm # { Press}, note = {a, b = c}\n}\n@misc(paren, title={P})";
        let v = parse(s);
        assert_eq!(v.len(), 2);
        assert_eq!((v[0].key.as_str(), v[0].kind.as_str(), v[0].line), ("knuth84", "article", 3));
        assert_eq!(v[0].fields["author"], "Donald {E.} Knuth");
        assert_eq!(v[0].fields["publisher"], "A. C. M. Press");
        assert_eq!(v[0].fields["note"], "a, b = c");
        assert_eq!(v[1].fields["title"], "P");
        assert_eq!(parse(&write(&v[0]))[0].fields, v[0].fields);
        assert_eq!(key(&v[0].fields, &["knuth1984literate".into()]), "knuth1984literatea");
        assert_eq!(parse(&tidy(s, true)).len(), 2);
    }
}
