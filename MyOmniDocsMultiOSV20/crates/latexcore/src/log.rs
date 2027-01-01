//! Reads what TeX says while it works: errors, warnings and lines that do not fit, each with its file and line.
use regex_lite::Regex;
use serde::Serialize;
use std::sync::LazyLock;

#[derive(Clone, Debug, Serialize, PartialEq, Default)]
pub struct Note { pub level: String, pub file: String, pub line: usize, pub text: String, #[serde(skip_serializing_if = "String::is_empty")] pub near: String, #[serde(skip_serializing_if = "String::is_empty")] pub hint: String }

static LINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:on input line|at line|on line) (\d+)").unwrap());
static BOX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(Overfull|Underfull) \\([hv])box \(([^)]*)\) (?:in paragraph |in alignment |detected )?(?:has occurred |at lines? )?(\d*)").unwrap());
static FILE_LINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^((?:[A-Za-z]:)?[^:\s][^:]*\.(?:tex|sty|cls|bib|bbl|ltx|def)):(\d+): (.*)$").unwrap());
static WARN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(LaTeX|Package|Class|LaTeX3|Module)(?: ([\w@.-]+))?(?: Font)? Warning: (.*)$").unwrap());
static LNUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^l\.(\d+) ?(.*)$").unwrap());

/// Lines TeX broke at 79 letters are put together again.
pub fn whole(s: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![]; let mut open = false;
    for l in s.lines() {
        let l = l.trim_end_matches('\r');
        if open { out.last_mut().unwrap().push_str(l) } else { out.push(l.into()) }
        open = l.len() == 79 || l.chars().count() == 79;
    }
    out
}

pub fn parse(s: &str) -> Vec<Note> { parse_in(s, &|_| None) }
/// `known` gives the file a name without an ending stands for ("(sub" for sub.tex).
pub fn parse_in(s: &str, known: &dyn Fn(&str) -> Option<String>) -> Vec<Note> {
    let lines = whole(s);
    let mut files: Vec<String> = vec![]; let mut out: Vec<Note> = vec![];
    let now = |files: &[String]| files.iter().rev().find(|f| !f.is_empty()).cloned().unwrap_or_default();
    let mut i = 0;
    while i < lines.len() {
        let l = &lines[i];
        i += 1;
        if let Some(c) = BOX.captures(l) {
            out.push(Note { level: "box".into(), file: now(&files), line: c[4].parse().unwrap_or(0), text: l[..l.find(") ").map_or(l.len(), |i| i + 1)].into(), ..Note::default() });
            // What follows is the text of that line, not files.
            while i < lines.len() && !lines[i].is_empty() && !lines[i].starts_with(['!', '(', ')']) && (!lines[i].starts_with('[') || lines[i].starts_with("[]")) { i += 1 }
            continue;
        }
        if let Some(c) = FILE_LINE.captures(l) {
            let (near, n) = context(&lines, i, true);
            i = n.1;
            out.push(Note { level: "error".into(), file: clean(&c[1]), line: c[2].parse().unwrap_or(0), text: c[3].into(), near, ..Note::default() });
            continue;
        }
        if let Some(m) = l.strip_prefix("! ") {
            let mut text = m.trim().to_string();
            // Package messages go on in the next lines.
            let mut j = i;
            while j < lines.len() && lines[j].starts_with('(') && lines[j].contains(")  ") { text.push(' '); text.push_str(lines[j].split_once(')').unwrap().1.trim()); j += 1 }
            let (near, (line, n)) = context(&lines, j, false);
            if text.starts_with("==> Fatal error") || text.starts_with("Emergency stop") && out.last().is_some_and(|o| o.level == "error") { i = n; continue }
            i = n;
            out.push(Note { level: "error".into(), file: now(&files), line, text, near, ..Note::default() });
            continue;
        }
        if let Some(c) = WARN.captures(l) {
            let mut text = c[3].trim().to_string();
            let own = c.get(2).map_or(String::new(), |m| m.as_str().into());
            while i < lines.len() && !text.ends_with('.') || i < lines.len() && !own.is_empty() && lines[i].starts_with(&format!("({own})")) {
                let next = lines[i].trim();
                if next.is_empty() || next.starts_with(['!', '[']) { break }
                text.push(' '); text.push_str(next.strip_prefix(&format!("({own})")).unwrap_or(next).trim()); i += 1;
            }
            let line = LINE.captures(&text).and_then(|c| c[1].parse().ok()).unwrap_or(0);
            let text = if own.is_empty() { text } else { format!("{own}: {text}") };
            if text.starts_with("There were ") { continue }
            out.push(Note { level: "warning".into(), file: now(&files), line, text, ..Note::default() });
            continue;
        }
        if let Some(x) = l.strip_prefix("Missing character: ") { out.push(Note { level: "warning".into(), file: now(&files), text: format!("Missing character: {x}"), ..Note::default() }); continue }
        if let Some(x) = l.strip_prefix("Warning--") { if x.starts_with("jnrlst (dependency") { continue } // How a style of REVTeX says that all is well.
            out.push(Note { level: "warning".into(), text: format!("BibTeX: {x}"), ..Note::default() }); continue }
        track(l, &mut files, known);
    }
    for n in &mut out { n.hint = hint(&n.text).into(); }
    let mut seen = std::collections::HashSet::new();
    out.retain(|n| !(n.level == "warning" && harmless(&n.text)) && seen.insert((n.level.clone(), n.file.clone(), n.line, n.text.clone())));
    out
}
/// What TeX mentions although nobody has to do anything about it; the log has it.
fn harmless(t: &str) -> bool { t.starts_with("shellesc: ") || t.starts_with("Unused global option") || t.starts_with("Font: ") || t.contains("in font nullfont") }
/// The place TeX shows after an error: the words, the line, and where to go on reading.
fn context(lines: &[String], from: usize, short: bool) -> (String, (usize, usize)) {
    for (j, l) in lines.iter().enumerate().skip(from).take(if short { 6 } else { 14 }) {
        if j > from && (l.starts_with("! ") || FILE_LINE.is_match(l)) { break }
        if let Some(c) = LNUM.captures(l) { return (c[2].trim().into(), (c[1].parse().unwrap_or(0), j + 1)) }
    }
    (String::new(), (0, from))
}
fn clean(f: &str) -> String { f.trim_start_matches("./").replace('\\', "/") }
/// Follows "(file" and ")".
fn track(l: &str, files: &mut Vec<String>, known: &dyn Fn(&str) -> Option<String>) {
    let c: Vec<char> = l.chars().collect(); let mut i = 0;
    while i < c.len() {
        match c[i] {
            '(' => {
                let mut j = i + 1;
                while j < c.len() && !matches!(c[j], '(' | ')' | '[' | '{' | '<') && !(c[j].is_whitespace() && ends(&c[i + 1..j])) { j += 1 }
                let name: String = c[i + 1..j].iter().collect(); let name = name.trim();
                files.push(if ends(&name.chars().collect::<Vec<_>>()) { clean(name) } else { Some(name.split_whitespace().next().unwrap_or("")).filter(|n| !n.is_empty() && !n.contains(['\\', '*'])).and_then(known).unwrap_or_default() });
                i = j; continue;
            }
            ')' => { files.pop(); }
            _ => {}
        }
        i += 1;
    }
}
fn ends(c: &[char]) -> bool { let n = c.iter().rposition(|c| *c == '.'); n.is_some_and(|n| { let e = c.len() - n - 1; (1..=5).contains(&e) && c[n + 1..].iter().all(|c| c.is_ascii_alphanumeric()) && !c[n + 1].is_ascii_digit() }) }

/// A name for what usually goes wrong here; the page has the words for it.
fn hint(t: &str) -> &'static str {
    let has = |w: &str| t.contains(w);
    if has("Undefined control sequence") { "undefined" } else if has("not found") && has("File") { if has(".sty") || has(".cls") { "package" } else { "file" } } else if has("Missing $ inserted") { "math" } else if has("Missing } inserted") || has("Extra }") || has("Missing { inserted") || has("File ended while scanning") { "brace" } else if has("Runaway argument") || has("Paragraph ended before") { "runaway" } else if has("Environment") && has("undefined") { "environment" } else if has("\\begin{") && has("ended by") { "nesting" } else if has("Misplaced alignment tab") || has("Extra alignment tab") { "ampersand" } else if has("Illegal parameter number") || has("You can't use `macro parameter") { "hash" } else if has("Double superscript") || has("Double subscript") { "double" } else if has("There's no line here to end") { "newline" } else if has("already defined") { "defined" } else if has("Citation") && has("undefined") { "cite" } else if has("Reference") && has("undefined") { "ref" } else if has("Rerun") || has("may have changed") { "rerun" } else if has("Overfull") { "overfull" } else if has("Underfull") { "underfull" } else if has("Missing character") || has("Font shape") { "font" } else if has("Lonely \\item") || has("missing \\item") { "item" } else if has("Option clash") { "clash" } else if has("Unknown option") { "option" } else if has("Dimension too large") || has("Illegal unit of measure") || has("Missing number") { "number" } else if has("can be used only in preamble") { "preamble" } else if has("Missing \\begin{document}") { "begin" } else { "" }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_log_is_read() {
        let s = "(main.tex\nLaTeX2e <2021>\n(article.cls\nDocument Class: article 2021 v1.4n Standard (size10.clo)) (ch/a.tex\n\nLaTeX Warning: Reference `x' on page 1 undefined on input line 12.\n\n! Undefined control sequence.\nl.7 \\foo\n         bar\nOverfull \\hbox (12.3pt too wide) in paragraph at lines 9--11\n[]\\T1/cmr/m/n/10 text (more\n\n) \n\nPackage hyperref Warning: Token not allowed in a PDF string\n(hyperref)                removing `math shift' on input line 30.\n\n! LaTeX Error: File `nope.sty' not found.\n\nType X to quit\n\nl.3 \\begin\n)\n./b.tex:4: Missing $ inserted.\n";
        let v = parse(s);
        let short: Vec<_> = v.iter().map(|n| (n.level.as_str(), n.file.as_str(), n.line, n.hint.as_str())).collect();
        assert_eq!(short, [("warning", "ch/a.tex", 12, "ref"), ("error", "ch/a.tex", 7, "undefined"), ("box", "ch/a.tex", 9, "overfull"), ("warning", "main.tex", 30, ""), ("error", "main.tex", 3, "package"), ("error", "b.tex", 4, "math")]);
        assert_eq!(v[1].near, "\\foo");
        assert_eq!(v[2].text, "Overfull \\hbox (12.3pt too wide)");
    }
}
