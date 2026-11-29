//! The tokenizer: identifiers, numbers, strings, punctuation and preprocessor lines (comments are skipped), each with
//! its line (1-based) and column in UTF-16 code units (the editor's unit), and whether it starts its line.
//! Everything syntax-significant is ASCII; other bytes (UTF-8) count as identifier characters, so Korean or other
//! non-Latin names work.
use crate::lang::{Language, Syntax};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Ident,
    Num,
    Str,
    Punct,
    /// A whole preprocessor line (`#define X 1`, continued lines included).
    Pre,
}

#[derive(Clone, Copy, Debug)]
pub struct Tok {
    pub kind: Kind,
    pub start: u32,
    pub end: u32,
    pub line: u32,
    pub col: u32,
    /// The first token of its line.
    pub first: bool,
    /// The indentation of its line (tabs count 8, the way Python reads them).
    pub indent: u16,
}

pub struct Lexed<'a> {
    pub src: &'a str,
    pub toks: Vec<Tok>,
    /// Byte offset where each line starts (index 0 = line 1).
    pub line_starts: Vec<u32>,
    /// Comment ranges (byte start, byte end) — the outline uses them for doc comments, search can skip them.
    pub comments: Vec<(u32, u32)>,
}

impl<'a> Lexed<'a> {
    pub fn text(&self, t: &Tok) -> &'a str {
        &self.src[t.start as usize..t.end as usize]
    }
    pub fn line_text(&self, line: u32) -> &'a str {
        let i = (line.max(1) - 1) as usize;
        if i >= self.line_starts.len() {
            return "";
        }
        let start = self.line_starts[i] as usize;
        let end = self.line_starts.get(i + 1).map(|&e| e as usize).unwrap_or(self.src.len());
        self.src[start..end].trim_end_matches(['\n', '\r'])
    }
    pub fn lines(&self) -> u32 {
        self.line_starts.len() as u32
    }
}

pub fn line_starts(src: &str) -> Vec<u32> {
    let mut v = vec![0u32];
    for (i, b) in src.bytes().enumerate() {
        if b == b'\n' {
            v.push(i as u32 + 1);
        }
    }
    v
}

#[inline]
fn ident_start(b: u8, syn: &Syntax) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b >= 0x80 || (syn.dollar && b == b'$')
}
#[inline]
fn ident_char(b: u8, syn: &Syntax) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b >= 0x80 || (syn.dollar && b == b'$')
}

struct Cursor<'a> {
    b: &'a [u8],
    i: usize,
    line: u32,
    col: u32,
    line_start: bool,
    indent: u16,
}

impl<'a> Cursor<'a> {
    #[inline]
    fn peek(&self, k: usize) -> u8 {
        *self.b.get(self.i + k).unwrap_or(&0)
    }
    #[inline]
    fn starts(&self, s: &str) -> bool {
        self.b[self.i..].starts_with(s.as_bytes())
    }
    #[inline]
    fn starts_nocase(&self, s: &str) -> bool {
        let n = s.len();
        self.i + n <= self.b.len() && self.b[self.i..self.i + n].eq_ignore_ascii_case(s.as_bytes())
    }
    /// Moves one byte, keeping the line and the UTF-16 column.
    #[inline]
    fn bump(&mut self) {
        let c = self.b[self.i];
        self.i += 1;
        if c == b'\n' {
            self.line += 1;
            self.col = 0;
            self.line_start = true;
            self.indent = 0;
        } else if c < 0x80 {
            self.col += 1;
        } else if c >= 0xF0 {
            self.col += 2;
        } else if c >= 0xC0 {
            self.col += 1;
        }
    }
    fn bump_n(&mut self, n: usize) {
        for _ in 0..n {
            if self.i < self.b.len() {
                self.bump();
            }
        }
    }
    fn done(&self) -> bool {
        self.i >= self.b.len()
    }
}

/// Splits the source into tokens for the language.
pub fn lex<'a>(src: &'a str, lang: &Language) -> Lexed<'a> {
    let syn = &lang.syntax;
    let b = src.as_bytes();
    let mut c = Cursor { b, i: 0, line: 1, col: 0, line_start: true, indent: 0 };
    let mut toks: Vec<Tok> = Vec::with_capacity(src.len() / 5);
    let mut comments = Vec::new();
    let mut at_line_start_tok = true; // no token yet on this line
    let prime_is_punct = matches!(lang.id, "matlab" | "haskell" | "julia");
    let backslash_escapes = !matches!(lang.id, "vb" | "sql" | "pascal" | "fortran" | "vhdl" | "batch");
    let mut last_line = 1u32;
    // Skip a byte-order mark.
    if src.starts_with('\u{feff}') {
        c.i = 3;
    }
    let mut seen = 0usize;
    while !c.done() {
        if toks.len() != seen {
            // after a token: the rest of its (last) line is not the start of a line
            seen = toks.len();
            if let Some(t) = toks.last() {
                if c.line != t.line {
                    c.line_start = false;
                }
            }
            last_line = c.line;
            at_line_start_tok = false;
        }
        if c.line != last_line {
            last_line = c.line;
            at_line_start_tok = true;
        }
        let ch = c.peek(0);
        // whitespace (and the indentation of the line)
        if ch == b' ' || ch == b'\t' || ch == b'\r' || ch == b'\n' || ch == 0x0c {
            if c.line_start && (ch == b' ' || ch == b'\t') {
                c.indent = c.indent.saturating_add(if ch == b'\t' { 8 - (c.indent % 8) } else { 1 });
            }
            c.bump();
            continue;
        }
        let start = c.i;
        let (line, col) = (c.line, c.col);
        let first = at_line_start_tok;
        let indent = c.indent;
        c.line_start = false;
        let prev = if start > 0 { b[start - 1] } else { b'\n' };
        let push = |toks: &mut Vec<Tok>, kind: Kind, end: usize| {
            toks.push(Tok { kind, start: start as u32, end: end as u32, line, col, first, indent });
        };
        // block comments
        if let Some((_, close)) = syn.block.iter().find(|(open, _)| c.starts(open)) {
            let open_len = syn.block.iter().find(|(o, _)| c.starts(o)).map(|(o, _)| o.len()).unwrap_or(2);
            c.bump_n(open_len);
            while !c.done() && !c.starts(close) {
                c.bump();
            }
            c.bump_n(close.len());
            comments.push((start as u32, c.i as u32));
            continue;
        }
        // line comments
        let line_comment = syn.line.iter().any(|p| {
            let hit = if syn.nocase { c.starts_nocase(p) } else { c.starts(p) };
            if !hit {
                return false;
            }
            match *p {
                "#" => !(prev.is_ascii_alphanumeric() || prev == b'$' || prev == b'{' || prev == b'_'),
                "REM " | "rem " | "::" => first,
                _ => true,
            }
        });
        if line_comment && !(lang.id == "php" && c.starts("#[")) && !(lang.id == "rust") {
            while !c.done() && c.peek(0) != b'\n' {
                c.bump();
            }
            comments.push((start as u32, c.i as u32));
            continue;
        }
        if lang.id == "rust" && c.starts("//") {
            while !c.done() && c.peek(0) != b'\n' {
                c.bump();
            }
            comments.push((start as u32, c.i as u32));
            continue;
        }
        // preprocessor lines
        if syn.preproc && ch == b'#' && first {
            loop {
                if c.done() || c.peek(0) == b'\n' {
                    break;
                }
                if c.peek(0) == b'\\' && (c.peek(1) == b'\n' || (c.peek(1) == b'\r' && c.peek(2) == b'\n')) {
                    c.bump();
                    if c.peek(0) == b'\r' {
                        c.bump();
                    }
                    c.bump();
                    continue;
                }
                // a comment ends the directive's text (and is read as a comment)
                if c.starts("//") || c.starts("/*") {
                    break;
                }
                c.bump();
            }
            push(&mut toks, Kind::Pre, c.i);
            continue;
        }
        // Rust: raw strings, byte strings, lifetimes
        if syn.rust {
            if (ch == b'r' && (c.peek(1) == b'#' || c.peek(1) == b'"')) || (ch == b'b' && c.peek(1) == b'r' && (c.peek(2) == b'#' || c.peek(2) == b'"')) {
                let save = (c.i, c.line, c.col);
                c.bump_n(if ch == b'b' { 2 } else { 1 });
                let mut hashes = 0;
                while c.peek(0) == b'#' {
                    hashes += 1;
                    c.bump();
                }
                if c.peek(0) == b'"' {
                    c.bump();
                    let close: Vec<u8> = std::iter::once(b'"').chain(std::iter::repeat(b'#').take(hashes)).collect();
                    while !c.done() && !b[c.i..].starts_with(&close) {
                        c.bump();
                    }
                    c.bump_n(close.len());
                    push(&mut toks, Kind::Str, c.i);
                    at_line_start_tok = false;
                    continue;
                }
                (c.i, c.line, c.col) = save;
            }
            if ch == b'\'' && ident_start(c.peek(1), syn) && c.peek(2) != b'\'' && !(c.peek(1) == b'\\') {
                // a lifetime or a label: 'a
                c.bump();
                while !c.done() && ident_char(c.peek(0), syn) {
                    c.bump();
                }
                push(&mut toks, Kind::Punct, c.i);
                at_line_start_tok = false;
                continue;
            }
        }
        // C++ raw strings R"delim( … )delim"
        if ch == b'R' && c.peek(1) == b'"' && (lang.id == "cpp" || lang.id == "c") {
            let rest = &src[c.i + 2..];
            if let Some(paren) = rest.find('(') {
                let delim = &rest[..paren];
                if delim.len() <= 16 && !delim.contains(['\n', ' ', '"']) {
                    let close = format!("){delim}\"");
                    c.bump_n(2 + paren + 1);
                    while !c.done() && !c.starts(&close) {
                        c.bump();
                    }
                    c.bump_n(close.len());
                    push(&mut toks, Kind::Str, c.i);
                    at_line_start_tok = false;
                    continue;
                }
            }
        }
        // strings
        if syn.quotes.contains(&ch) && !(ch == b'\'' && prime_is_punct && (ident_char(prev, syn) || prev == b')' || prev == b']' || prev == b'\'' || prev == b'.')) {
            if syn.triple && c.peek(1) == ch && c.peek(2) == ch {
                c.bump_n(3);
                while !c.done() && !(c.peek(0) == ch && c.peek(1) == ch && c.peek(2) == ch) {
                    if c.peek(0) == b'\\' {
                        c.bump();
                    }
                    if !c.done() {
                        c.bump();
                    }
                }
                c.bump_n(3);
            } else {
                c.bump();
                let multiline = ch == b'`' || lang.id == "shell" || lang.id == "perl" || lang.id == "ruby" || lang.id == "php" || lang.id == "sql" || lang.id == "r";
                while !c.done() {
                    let x = c.peek(0);
                    if x == b'\\' && backslash_escapes {
                        c.bump();
                        if !c.done() {
                            c.bump();
                        }
                        continue;
                    }
                    if x == ch {
                        c.bump();
                        break;
                    }
                    if x == b'\n' && !multiline {
                        break;
                    }
                    c.bump();
                }
            }
            push(&mut toks, Kind::Str, c.i);
            at_line_start_tok = false;
            continue;
        }
        // numbers
        if ch.is_ascii_digit() || (ch == b'.' && c.peek(1).is_ascii_digit()) {
            c.bump();
            while !c.done() {
                let x = c.peek(0);
                if x.is_ascii_alphanumeric() || x == b'_' || x == b'.' && c.peek(1).is_ascii_digit() || x == b'\'' && c.peek(1).is_ascii_hexdigit() && lang.id == "cpp" {
                    c.bump();
                } else if (x == b'+' || x == b'-') && matches!(b[c.i - 1], b'e' | b'E' | b'p' | b'P') && !src[start..c.i].starts_with("0x") {
                    c.bump();
                } else {
                    break;
                }
            }
            push(&mut toks, Kind::Num, c.i);
            at_line_start_tok = false;
            continue;
        }
        // identifiers
        if ident_start(ch, syn) {
            c.bump();
            while !c.done() {
                let x = c.peek(0);
                if ident_char(x, syn) || (syn.dash && x == b'-' && ident_char(c.peek(1), syn)) {
                    c.bump();
                } else {
                    break;
                }
            }
            push(&mut toks, Kind::Ident, c.i);
            at_line_start_tok = false;
            continue;
        }
        // punctuation (a few pairs stay together)
        let two = [ch, c.peek(1)];
        let pair = matches!(&two, b"::" | b"->" | b"=>") || (lang.id == "r" && &two == b"<-") || (lang.id == "go" && &two == b":=");
        c.bump_n(if pair { 2 } else { 1 });
        push(&mut toks, Kind::Punct, c.i);
        at_line_start_tok = false;
    }
    Lexed { src, toks, line_starts: line_starts(src), comments }
}

/// The identifiers of a text that are code (not in comments or strings), for references and completion.
pub fn identifiers<'a, 'b>(lexed: &'b Lexed<'a>) -> impl Iterator<Item = &'a str> + 'b {
    lexed.toks.iter().filter(|t| t.kind == Kind::Ident).map(move |t| lexed.text(t))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lang::by_id;

    fn kinds(src: &str, id: &str) -> Vec<(Kind, String)> {
        let l = lex(src, by_id(id).unwrap());
        l.toks.iter().map(|t| (t.kind, l.text(t).to_string())).collect()
    }

    #[test]
    fn c_comments_strings_preproc() {
        let k = kinds("#define MAX 10 // x\nint a = \"/* no */\"; /* c */ int b;", "c");
        assert_eq!(k[0], (Kind::Pre, "#define MAX 10 ".into()));
        assert!(k.contains(&(Kind::Str, "\"/* no */\"".into())));
        assert!(k.contains(&(Kind::Ident, "b".into())));
        assert!(!k.iter().any(|(_, s)| s.contains("c */")));
    }

    #[test]
    fn utf16_columns_and_lines() {
        let l = lex("가나 x\n😀 y", by_id("c").unwrap());
        let x = l.toks.iter().find(|t| l.text(t) == "x").unwrap();
        assert_eq!((x.line, x.col), (1, 3));
        let y = l.toks.iter().find(|t| l.text(t) == "y").unwrap();
        assert_eq!((y.line, y.col), (2, 3));
    }

    #[test]
    fn rust_lifetimes_and_raw() {
        let k = kinds("fn f<'a>(x: &'a str) -> &'a str { r#\"a \" b\"# }", "rust");
        assert!(k.contains(&(Kind::Str, "r#\"a \" b\"#".into())));
        assert!(k.contains(&(Kind::Punct, "->".into())));
    }

    #[test]
    fn python_triple() {
        let k = kinds("def f():\n    \"\"\"doc\n    more\"\"\"\n    return 1", "python");
        assert!(k.iter().any(|(kd, s)| *kd == Kind::Str && s.contains("more")));
        assert!(k.contains(&(Kind::Ident, "return".into())));
    }
}
