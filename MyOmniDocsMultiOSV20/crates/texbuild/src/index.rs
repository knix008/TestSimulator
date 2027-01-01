//! The index of a document: reads the `.idx` file LaTeX writes and gives the `.ind` file it wants.
//! Korean words stand under their first consonant, Latin ones under their letter.
use std::collections::BTreeMap;

#[derive(Default)]
struct Entry { pages: Vec<(String, String)>, kids: BTreeMap<Key, Entry> }
/// Group, sorting words, printed words.
type Key = (u8, String, String);

const LEAD: [char; 19] = ['ㄱ', 'ㄱ', 'ㄴ', 'ㄷ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅂ', 'ㅅ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
fn letter(s: &str) -> (u8, String) {
    match s.chars().next() {
        Some(c) if ('가'..='힣').contains(&c) => (3, LEAD[(c as u32 - 0xac00) as usize / 588].into()),
        Some(c) if c.is_alphabetic() => (2, c.to_uppercase().collect()),
        Some(c) if c.is_numeric() => (1, "0–9".into()),
        _ => (0, "Symbols".into()),
    }
}
/// Splits at a sign; `"` before a sign makes it an ordinary one, and signs in braces do not count.
fn cut(s: &str, at: char) -> Vec<String> {
    let mut v = vec![String::new()]; let mut it = s.chars(); let mut last = ' ';
    while let Some(c) = it.next() {
        if c == '"' && last != '\\' { if let Some(n) = it.next() { let l = v.last_mut().unwrap(); if at == '\0' { l.push(n) } else { l.push('"'); l.push(n) } } last = ' '; continue }
        if c == at { v.push(String::new()) } else { v.last_mut().unwrap().push(c) }
        last = c;
    }
    v
}
fn plain(s: &str) -> String { cut(s, '\0').remove(0) }
fn args(l: &str) -> Option<(&str, &str)> {
    let r = l.trim().strip_prefix("\\indexentry")?.trim_start().strip_prefix('{')?;
    let mut deep = 1;
    for (i, c) in r.char_indices() { match c { '{' => deep += 1, '}' => { deep -= 1; if deep == 0 { let p = r[i + 1..].trim().strip_prefix('{')?.strip_suffix('}')?; return Some((&r[..i], p)) } } _ => {} } }
    None
}
pub fn make(idx: &str) -> String {
    let mut root = Entry::default();
    for (word, page) in idx.lines().filter_map(args) {
        let parts = cut(word, '|');
        let how = parts.get(1).map(|h| plain(h)).unwrap_or_default();
        let mut at = &mut root;
        for p in cut(&parts[0], '!').into_iter().take(3) {
            let v = cut(&p, '@');
            let sort = plain(v[0].trim()); let show = plain(v.get(1).map_or(v[0].trim(), |s| s.trim()));
            at = at.kids.entry((letter(&sort).0, sort.to_lowercase(), show)).or_default();
        }
        let p = (page.to_string(), how);
        if !at.pages.contains(&p) { at.pages.push(p) }
    }
    if root.kids.is_empty() { return String::new() }
    let mut o = String::from("\\begin{theindex}\n"); let mut now = String::new();
    for (k, e) in &root.kids {
        let head = letter(&k.1).1;
        if head != now { if !now.is_empty() { o += "\n  \\indexspace\n" } o += &format!("\n  {{\\bfseries {head}}}\\nopagebreak\n"); now = head }
        write(&mut o, k, e, 0);
    }
    o + "\n\\end{theindex}\n"
}
fn write(o: &mut String, k: &Key, e: &Entry, deep: usize) {
    *o += &format!("  {}{} {}", "  ".repeat(deep), ["\\item", "\\subitem", "\\subsubitem"][deep.min(2)], k.2);
    // 3, 4, 5 → 3–5; "(" and ")" open and close a range.
    let mut out: Vec<String> = vec![]; let mut run: Option<(i64, i64)> = None; let mut open: Option<String> = None;
    let close = |run: &mut Option<(i64, i64)>, out: &mut Vec<String>| if let Some((a, b)) = run.take() { if b - a >= 2 { out.push(format!("{a}--{b}")) } else { out.extend((a..=b).map(|n| n.to_string())) } };
    for (p, how) in &e.pages {
        if let Some(h) = how.strip_prefix('(') { let _ = h; close(&mut run, &mut out); open = Some(p.clone()); continue }
        if how.starts_with(')') { if let Some(a) = open.take() { out.push(if a == *p { a } else { format!("{a}--{p}") }) } continue }
        if open.is_some() { continue }
        if how.is_empty() { if let Ok(n) = p.parse::<i64>() { match &mut run { Some((_, b)) if n == *b + 1 => *b = n, Some((_, b)) if n == *b => {} _ => { close(&mut run, &mut out); run = Some((n, n)) } } continue } }
        close(&mut run, &mut out);
        out.push(if how.is_empty() { p.clone() } else { format!("\\{how}{{{p}}}") });
    }
    close(&mut run, &mut out);
    if let Some(a) = open { out.push(a) }
    if !out.is_empty() { *o += &format!(", {}", out.join(", ")) }
    o.push('\n');
    for (k, e) in &e.kids { write(o, k, e, deep + 1) }
}
#[cfg(test)]
mod tests {
    #[test]
    fn words_are_sorted_and_pages_joined() {
        let i = super::make("\\indexentry{나무}{3}\n\\indexentry{beta}{1}\n\\indexentry{가지!작은}{4}\n\\indexentry{Alpha}{1}\n\\indexentry{Alpha}{2}\n\\indexentry{Alpha}{3}\n\\indexentry{gam@\\textbf{G}|see{beta}}{5}\n\\indexentry{a\"!b}{9}\n\\indexentry{r|(}{2}\n\\indexentry{r|)}{6}\n");
        let at = |s: &str| i.find(s).unwrap_or_else(|| panic!("{s} in {i}"));
        assert!(at("\\item a!b, 9") < at("Alpha, 1--3") && at("Alpha") < at("beta, 1") && at("beta, 1") < at("ㄱ") && at("\\subitem 작은, 4") < at("ㄴ"));
        at("\\item \\textbf{G}, \\see{beta}{5}"); at("\\item r, 2--6");
        assert_eq!(super::make(""), "");
    }
}
