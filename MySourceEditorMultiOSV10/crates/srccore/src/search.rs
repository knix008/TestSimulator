//! Find and replace in text (UltraEdit/Source Insight): plain or regular expression, case, whole words, and
//! the file filters of "find in files" (`*.c;*.h`, exclusions like `node_modules;.git`). Positions are lines and
//! UTF-16 columns plus absolute UTF-16 offsets — what the editor uses.
use regex::{Regex, RegexBuilder};
use serde_json::{json, Value};

#[derive(Clone, Debug, Default)]
pub struct Pattern {
    pub value: String,
    pub regex: bool,
    pub case_sensitive: bool,
    pub whole_word: bool,
    /// `.` matches line breaks, `^`/`$` per line (multi-line mode is always on)
    pub dot_all: bool,
}

impl Pattern {
    pub fn from_json(v: &Value) -> Pattern {
        Pattern {
            value: v.get("value").and_then(Value::as_str).unwrap_or("").to_string(),
            regex: v.get("regex").and_then(Value::as_bool).unwrap_or(false),
            case_sensitive: v.get("caseSensitive").and_then(Value::as_bool).unwrap_or(false),
            whole_word: v.get("wholeWord").and_then(Value::as_bool).unwrap_or(false),
            dot_all: v.get("dotAll").and_then(Value::as_bool).unwrap_or(false),
        }
    }

    pub fn compile(&self) -> Result<Regex, String> {
        if self.value.is_empty() {
            return Err("empty pattern".into());
        }
        let body = if self.regex { self.value.clone() } else { regex::escape(&self.value) };
        let body = if self.whole_word { format!(r"\b(?:{body})\b") } else { body };
        RegexBuilder::new(&body)
            .case_insensitive(!self.case_sensitive)
            .multi_line(true)
            .dot_matches_new_line(self.dot_all)
            .size_limit(64 << 20)
            .build()
            .map_err(|e| format!("{e}"))
    }
}

/// Positions in a text: byte offset → (line 1-based, UTF-16 column, absolute UTF-16 offset), walking forward.
pub struct Positions<'a> {
    text: &'a str,
    byte: usize,
    line: u32,
    line_start: usize,
    abs16: usize,
}

impl<'a> Positions<'a> {
    pub fn new(text: &'a str) -> Self {
        Positions { text, byte: 0, line: 1, line_start: 0, abs16: 0 }
    }
    /// Positions must be asked in increasing order.
    pub fn at(&mut self, b: usize) -> (u32, u32, usize) {
        let b = b.min(self.text.len());
        if b < self.byte {
            *self = Positions::new(self.text);
        }
        let seg = &self.text[self.byte..b];
        for (i, ch) in seg.char_indices() {
            self.abs16 += ch.len_utf16();
            if ch == '\n' {
                self.line += 1;
                self.line_start = self.byte + i + 1;
            }
        }
        self.byte = b;
        let col = self.text[self.line_start..b].encode_utf16().count() as u32;
        (self.line, col, self.abs16)
    }
    pub fn line_text(&self, line_start: usize) -> &'a str {
        let end = self.text[line_start..].find('\n').map(|e| line_start + e).unwrap_or(self.text.len());
        self.text[line_start..end].trim_end_matches('\r')
    }
}

#[derive(Debug, Clone)]
pub struct Match {
    pub line: u32,
    pub col: u32,
    pub from: usize,
    pub to: usize,
    pub len16: usize,
    pub line_text: String,
}

pub fn find_all(text: &str, re: &Regex, limit: usize) -> (Vec<Match>, usize) {
    let mut out = Vec::new();
    let mut count = 0;
    let mut pos = Positions::new(text);
    for m in re.find_iter(text) {
        if m.start() == m.end() && m.start() > 0 && m.start() == text.len() {
            break;
        }
        count += 1;
        if out.len() >= limit {
            continue;
        }
        let (line, col, from) = pos.at(m.start());
        let len16 = m.as_str().encode_utf16().count();
        let lt = pos.line_text(pos.line_start);
        let lt = if lt.len() > 400 { let mut e = 400; while !lt.is_char_boundary(e) { e -= 1; } &lt[..e] } else { lt };
        out.push(Match { line, col, from, to: from + len16, len16, line_text: lt.to_string() });
    }
    (out, count)
}

pub fn match_json(m: &Match) -> Value {
    json!({ "line": m.line, "col": m.col, "from": m.from, "to": m.to, "len": m.len16, "text": m.line_text })
}

/// Replaces all matches; `$1`, `${name}` in the replacement refer to groups when the pattern is a regex.
/// UltraEdit-style escapes `\n`, `\t`, `\\` work in the replacement too.
pub fn replace_all(text: &str, re: &Regex, replacement: &str, regex: bool, limit: Option<usize>) -> (String, usize) {
    let rep = unescape(replacement);
    let mut count = 0;
    let out = if regex {
        let n = limit.unwrap_or(0);
        let r = re.replacen(text, n, |caps: &regex::Captures| {
            count += 1;
            let mut dst = String::new();
            caps.expand(&rep, &mut dst);
            dst
        });
        r.into_owned()
    } else {
        let n = limit.unwrap_or(0);
        let r = re.replacen(text, n, |_: &regex::Captures| {
            count += 1;
            rep.clone()
        });
        r.into_owned()
    };
    (out, count)
}

pub fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\\' {
            match it.peek() {
                Some('n') => { it.next(); out.push('\n'); }
                Some('t') => { it.next(); out.push('\t'); }
                Some('r') => { it.next(); out.push('\r'); }
                Some('\\') => { it.next(); out.push('\\'); }
                _ => out.push(c),
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// A list of file name patterns: `*.c;*.h` or `*.{c,h}`; empty = everything.
pub struct Filter {
    include: Vec<Regex>,
    exclude: Vec<Regex>,
}

fn glob_to_regex(g: &str) -> Option<Regex> {
    let g = g.trim();
    if g.is_empty() {
        return None;
    }
    let mut r = String::from("(?i)^");
    let mut in_brace = false;
    for c in g.chars() {
        match c {
            '*' => r.push_str("[^/]*"),
            '?' => r.push_str("[^/]"),
            '{' => { in_brace = true; r.push_str("(?:"); }
            '}' if in_brace => { in_brace = false; r.push(')'); }
            ',' if in_brace => r.push('|'),
            c => r.push_str(&regex::escape(&c.to_string())),
        }
    }
    r.push('$');
    Regex::new(&r).ok()
}

impl Filter {
    pub fn new(include: &str, exclude: &str) -> Filter {
        let split = |s: &str| s.split([';', '|', '\n']).flat_map(|x| x.split(',').map(str::to_string).collect::<Vec<_>>()).filter_map(|x| glob_to_regex(&x)).collect::<Vec<_>>();
        // braces contain commas: split on ';' only when braces are present
        let inc = if include.contains('{') { include.split(';').filter_map(glob_to_regex).collect() } else { split(include) };
        Filter { include: inc, exclude: split(exclude) }
    }
    /// A file's name passes the include list.
    pub fn file(&self, name: &str) -> bool {
        (self.include.is_empty() || self.include.iter().any(|r| r.is_match(name))) && !self.exclude.iter().any(|r| r.is_match(name))
    }
    /// A folder is searched (not in the exclusions).
    pub fn folder(&self, name: &str) -> bool {
        !self.exclude.iter().any(|r| r.is_match(name))
    }
}

pub const DEFAULT_EXCLUDE: &str = ".git;.svn;.hg;node_modules;target;dist;build;out;bin;obj;.vs;.idea;.vscode;__pycache__;.venv;venv;.gradle;.next;.cache;coverage;*.min.js;*.map;*.lock";

/// Text that looks binary (a NUL in the first 8 KB) is not searched.
pub fn looks_binary(bytes: &[u8]) -> bool {
    let n = bytes.len().min(8192);
    let head = &bytes[..n];
    if head.starts_with(&[0xFF, 0xFE]) || head.starts_with(&[0xFE, 0xFF]) {
        return false;
    }
    head.contains(&0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_word_case() {
        let p = Pattern { value: "foo".into(), whole_word: true, ..Default::default() };
        let re = p.compile().unwrap();
        let (m, n) = find_all("foo food Foo\n가 foo", &re, 100);
        assert_eq!(n, 3);
        assert_eq!((m[2].line, m[2].col, m[2].from), (2, 2, 15));
    }

    #[test]
    fn regex_replace_groups() {
        let p = Pattern { value: r"(\w+)=(\d+)".into(), regex: true, case_sensitive: true, ..Default::default() };
        let re = p.compile().unwrap();
        let (out, n) = replace_all("a=1, b=22", &re, "$2:$1\\t", true, None);
        assert_eq!((out.as_str(), n), ("1:a\t, 22:b\t", 2));
    }

    #[test]
    fn filters() {
        let f = Filter::new("*.c;*.h", DEFAULT_EXCLUDE);
        assert!(f.file("main.C"));
        assert!(!f.file("main.cpp"));
        assert!(!f.folder("node_modules"));
        let g = Filter::new("*.{rs,toml}", "");
        assert!(g.file("Cargo.toml") && g.file("lib.rs") && !g.file("x.c"));
    }
}
