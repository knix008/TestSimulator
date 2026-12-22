//! UnicodeMath, the linear form of an equation ("a/b", "x^2", "√(x+1)", "∑_(i=1)^n▒i", "(■(a&b@c&d))"):
//! read into the TeX our equations are written in (math.rs), and an equation's TeX written as that line
//! (the "linear" display of an equation, and what the equation window's linear input starts from).
//!
//! What is read: letters, numbers and operators as they are; `/` (stacked fraction), `⁄` (skewed),
//! `∕` (linear), `¦` (without a bar); `^`, `_` and their arguments (brackets round an argument are
//! taken away); `√ ∛ ∜` and `√(n&x)`; big operators with limits and `▒` before their body; brackets of
//! every kind (`〖 〗` group without showing, `├ ┤` stand for no bracket); `■( & @ )` matrices and
//! `█( )` aligned rows; `"text"`; accents as combining marks after their base; `¯ ▁ ⏞ ⏟` bars and
//! braces; `┴ ┬` above and below; `\name` control words (Greek letters, symbols, the structure signs).

use crate::math::{self, Node};

/// The structure signs and other names UnicodeMath has beyond the symbols TeX names.
const WORDS: &[(&str, &str)] = &[
    ("sqrt", "√"), ("cbrt", "∛"), ("qdrt", "∜"), ("matrix", "■"), ("eqarray", "█"), ("naryand", "▒"), ("of", "▒"), ("above", "┴"), ("below", "┬"),
    ("atop", "¦"), ("ldiv", "∕"), ("sdiv", "⁄"), ("begin", "〖"), ("end", "〗"), ("open", "├"), ("close", "┤"), ("funcapply", "\u{2061}"),
    ("overbar", "¯"), ("underbar", "▁"), ("overbrace", "⏞"), ("underbrace", "⏟"), ("hat", "\u{302}"), ("tilde", "\u{303}"), ("bar", "\u{305}"),
    ("dot", "\u{307}"), ("ddot", "\u{308}"), ("vec", "\u{20d7}"), ("check", "\u{30c}"), ("breve", "\u{306}"), ("acute", "\u{301}"), ("grave", "\u{300}"),
    ("degree", "°"), ("box", "□"), ("rect", "▭"), ("thinsp", "\u{2009}"), ("medsp", "\u{205f}"), ("thicksp", "\u{2004}"), ("quad", "\u{2003}"),
];

/// Accents written as combining marks: (mark, TeX command).
const MARKS: &[(char, &str)] = &[
    ('\u{302}', "hat"), ('\u{303}', "tilde"), ('\u{304}', "bar"), ('\u{305}', "bar"), ('\u{307}', "dot"), ('\u{308}', "ddot"), ('\u{20d7}', "vec"), ('\u{20d6}', "overleftarrow"),
    ('\u{20e1}', "overleftrightarrow"), ('\u{30c}', "check"), ('\u{306}', "breve"), ('\u{301}', "acute"), ('\u{300}', "grave"), ('\u{30a}', "mathring"), ('\u{20db}', "dddot"),
];

const OPENERS: &str = "([{⟨⌊⌈〖├|‖";
const CLOSERS: &str = ")]}⟩⌋⌉〗┤|‖";
const LARGE: &str = "∑∏∐⋃⋂⨁⨂⋁⋀⨆⨄⨀∫∬∭∮∯∰";
/// Letter-like signs that are part of an operand.
const LETTERLIKE: &str = "∞∂∇ℏℓ∅ℵℶℷℸ℘ℜℑ△□°";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Plain,
    Tall,
    Matrix,
    Binom,
    /// Plain brackets round something (taken away when the group is an argument).
    Paren,
    Func,
    Large,
}

#[derive(Clone, Debug)]
struct Piece {
    tex: String,
    kind: Kind,
    /// The inside of a bracketed group, without its brackets.
    inner: Option<String>,
}

impl Piece {
    fn plain(tex: String) -> Self {
        Piece { tex, kind: Kind::Plain, inner: None }
    }
    /// The TeX as an argument: a bracketed group without its brackets.
    fn arg(&self) -> String {
        self.inner.clone().unwrap_or_else(|| self.tex.clone())
    }
}

struct Reader {
    chars: Vec<char>,
    at: usize,
    depth: u32,
}

/// UnicodeMath → TeX.
pub fn to_tex(text: &str) -> String {
    let mut r = Reader { chars: words(text).chars().collect(), at: 0, depth: 0 };
    let mut out = String::new();
    while r.at < r.chars.len() {
        let pieces = r.expr("");
        out.push_str(&join(&pieces));
        // A stray closer or separator: kept as it is.
        if let Some(c) = r.peek() {
            out.push_str(&op_tex(c));
            r.at += 1;
        }
    }
    out.trim().to_string()
}

/// `\name` control words as their signs; typed digraphs (<=, ->, !=) as theirs.
fn words(text: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' {
            let start = i + 1;
            let mut j = start;
            while j < chars.len() && chars[j].is_ascii_alphabetic() {
                j += 1;
            }
            let name: String = chars[start..j].iter().collect();
            let sign = WORDS.iter().find(|(n, _)| *n == name).map(|(_, s)| s.to_string()).or_else(|| math::symbol_of(&name));
            if let Some(sign) = sign.filter(|_| !name.is_empty()) {
                out.push_str(&sign);
                // (The space that ends a control word is not part of the equation.)
                i = if chars.get(j) == Some(&' ') { j + 1 } else { j };
                continue;
            }
            // A TeX command UnicodeMath has no sign for: kept, for the TeX.
            out.push('\\');
            out.push_str(&name);
            i = j.max(start);
            if j == start {
                i = start;
            }
            continue;
        }
        let two: String = chars[i..chars.len().min(i + 2)].iter().collect();
        let sign = match two.as_str() {
            "<=" => Some("≤"),
            ">=" => Some("≥"),
            "!=" => Some("≠"),
            "->" => Some("→"),
            "<-" => Some("←"),
            "+-" => Some("±"),
            "-+" => Some("∓"),
            "~=" => Some("≅"),
            "==" => Some("≡"),
            _ => None,
        };
        if let Some(s) = sign {
            out.push_str(s);
            i += 2;
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

fn join(pieces: &[Piece]) -> String {
    let mut out = String::new();
    for p in pieces {
        // A command name followed by a letter would run into it.
        if out.ends_with(|c: char| c.is_ascii_alphabetic()) && command_tail(&out) && p.tex.starts_with(|c: char| c.is_ascii_alphabetic()) {
            out.push(' ');
        }
        out.push_str(&p.tex);
    }
    out
}

/// Whether the text ends in a TeX command name (\alpha).
fn command_tail(s: &str) -> bool {
    let tail: String = s.chars().rev().take_while(|c| c.is_ascii_alphabetic()).collect();
    s[..s.len() - tail.len()].ends_with('\\')
}

/// An operator's TeX.
fn op_tex(c: char) -> String {
    match c {
        '-' | '−' => "-".into(),
        '{' => "\\{".into(),
        '}' => "\\}".into(),
        '\u{2061}' | '\u{2062}' | '\u{2063}' => String::new(),
        _ => math::tex_char(c).map(|t| t.trim_end().to_string() + if t.ends_with(' ') { " " } else { "" }).unwrap_or_else(|| c.to_string()),
    }
}

fn is_operand_char(c: char) -> bool {
    (c.is_alphanumeric() && !LARGE.contains(c)) || LETTERLIKE.contains(c) || c == '.'
}

fn delim(c: char) -> String {
    match c {
        '{' => "\\{".into(),
        '}' => "\\}".into(),
        '⟨' => "\\langle ".into(),
        '⟩' => "\\rangle ".into(),
        '⌊' => "\\lfloor ".into(),
        '⌋' => "\\rfloor ".into(),
        '⌈' => "\\lceil ".into(),
        '⌉' => "\\rceil ".into(),
        '‖' => "\\|".into(),
        '├' | '┤' => ".".into(),
        other => other.to_string(),
    }
}

fn group(s: &str) -> String {
    format!("{{{}}}", s.trim())
}

impl Reader {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }

    fn skip_spaces(&mut self) {
        while self.peek() == Some(' ') {
            self.at += 1;
        }
    }

    /// Pieces up to one of `stops` (left in place), a closing bracket or the end.
    fn expr(&mut self, stops: &str) -> Vec<Piece> {
        let mut out: Vec<Piece> = Vec::new();
        self.depth += 1;
        if self.depth > 60 {
            self.depth -= 1;
            let rest: String = self.chars[self.at..].iter().collect();
            self.at = self.chars.len();
            return vec![Piece::plain(format!("\\text{{{rest}}}"))];
        }
        loop {
            self.skip_spaces();
            let Some(c) = self.peek() else { break };
            if stops.contains(c) || (CLOSERS.contains(c) && !"|‖".contains(c)) || ((c == '|' || c == '‖') && stops.contains('|')) {
                break;
            }
            if c == '@' || c == '&' {
                break;
            }
            if let Some(space) = match c {
                '\u{2009}' => Some("\\,"),
                '\u{205f}' => Some("\\:"),
                '\u{2004}' => Some("\\;"),
                '\u{2005}' => Some("~"),
                '\u{2003}' => Some("\\quad "),
                '\u{2001}' => Some("\\qquad "),
                _ => None,
            } {
                self.at += 1;
                out.push(Piece::plain(space.into()));
                continue;
            }
            if self.starts_operand(c) {
                let mut a = self.operand();
                loop {
                    self.skip_spaces_before(&['/', '⁄', '∕', '¦']);
                    match self.peek() {
                        Some('/') => {
                            self.at += 1;
                            let b = self.operand_or_empty();
                            a = Piece { tex: format!("\\frac{}{}", group(&a.arg()), group(&b.arg())), kind: Kind::Tall, inner: None };
                        }
                        Some('⁄') => {
                            self.at += 1;
                            let b = self.operand_or_empty();
                            a = Piece { tex: format!("\\sfrac{}{}", group(&a.arg()), group(&b.arg())), kind: Kind::Tall, inner: None };
                        }
                        Some('∕') => {
                            self.at += 1;
                            let b = self.operand_or_empty();
                            a = Piece::plain(format!("{}/{}", group(&a.arg()), group(&b.arg())));
                        }
                        Some('¦') => {
                            self.at += 1;
                            let b = self.operand_or_empty();
                            a = Piece { tex: format!("\\binom{}{}", group(&a.arg()), group(&b.arg())), kind: Kind::Binom, inner: None };
                        }
                        _ => break,
                    }
                }
                out.push(a);
                continue;
            }
            // An operator, relation or punctuation.
            self.at += 1;
            let p = Piece::plain(op_tex(c));
            // Words over or under an arrow or a sign (→┴f).
            out.push(if matches!(self.peek(), Some('┴' | '┬')) { self.postfix(p) } else { p });
        }
        self.depth -= 1;
        out
    }

    /// Spaces before a fraction sign belong to it ("a / b").
    fn skip_spaces_before(&mut self, signs: &[char]) {
        let mut j = self.at;
        while self.chars.get(j) == Some(&' ') {
            j += 1;
        }
        if self.chars.get(j).is_some_and(|c| signs.contains(c)) {
            self.at = j;
        }
    }

    fn starts_operand(&self, c: char) -> bool {
        is_operand_char(c) && c != '.'
            || (c == '.' && self.chars.get(self.at + 1).is_some_and(char::is_ascii_digit))
            || OPENERS.contains(c)
            || LARGE.contains(c)
            || "√∛∜■█\"¯▁⏞⏟\\".contains(c)
    }

    fn operand_or_empty(&mut self) -> Piece {
        self.skip_spaces();
        match self.peek() {
            Some(c) if self.starts_operand(c) => self.operand(),
            _ => Piece::plain(String::new()),
        }
    }

    /// Entities side by side (no space or operator between them), each with its scripts and marks.
    fn operand(&mut self) -> Piece {
        let mut parts: Vec<Piece> = Vec::new();
        while let Some(c) = self.peek() {
            if !self.starts_operand(c) || (!parts.is_empty() && "|‖".contains(c)) {
                break;
            }
            let e = self.entity();
            let e = self.postfix(e);
            let stop = e.kind == Kind::Large || e.kind == Kind::Func;
            // `▒` only marks where a big operator's body starts ("∑_(i=1)^n▒i"): it is not written.
            if e.kind == Kind::Large && self.peek() == Some('▒') {
                self.at += 1;
            }
            parts.push(e);
            if stop {
                break;
            }
        }
        if parts.len() == 1 {
            return parts.pop().unwrap();
        }
        let kind = if parts.iter().any(|p| p.kind != Kind::Plain && p.kind != Kind::Paren) { Kind::Tall } else { Kind::Plain };
        Piece { tex: join(&parts), kind, inner: None }
    }

    /// Scripts, primes, accents and stacks after an entity.
    fn postfix(&mut self, mut e: Piece) -> Piece {
        let mut sub: Option<String> = None;
        let mut sup: Option<String> = None;
        loop {
            match self.peek() {
                Some('_') if sub.is_none() => {
                    self.at += 1;
                    sub = Some(self.script());
                }
                Some('^') if sup.is_none() => {
                    self.at += 1;
                    sup = Some(self.script());
                }
                Some(c @ ('′' | '″' | '\'')) if sup.is_none() => {
                    self.at += 1;
                    e.tex.push_str(if c == '″' { "''" } else { "'" });
                }
                Some(c) if MARKS.iter().any(|(m, _)| *m == c) => {
                    self.at += 1;
                    let cmd = MARKS.iter().find(|(m, _)| *m == c).map(|(_, n)| *n).unwrap_or("hat");
                    e = Piece::plain(format!("\\{cmd}{}", group(&e.arg())));
                }
                Some(c @ ('┴' | '┬')) => {
                    self.at += 1;
                    let mark = self.script();
                    if e.kind == Kind::Large || e.kind == Kind::Func {
                        if c == '┴' { sup = Some(mark) } else { sub = Some(mark) }
                    } else {
                        e = Piece { tex: format!("\\{}{}{}", if c == '┴' { "overset" } else { "underset" }, group(&mark), group(&e.arg())), kind: Kind::Tall, inner: None };
                    }
                }
                _ => break,
            }
        }
        if sub.is_none() && sup.is_none() {
            return e;
        }
        let mut tex = e.tex.clone();
        if e.kind == Kind::Plain && tex.chars().count() > 1 && !tex.starts_with('\\') && !tex.chars().all(|c| c.is_ascii_digit() || c == '.') {
            tex = group(&tex);
        }
        if let Some(s) = sub {
            tex.push_str(&format!("_{}", group(&s)));
        }
        if let Some(s) = sup {
            tex.push_str(&format!("^{}", group(&s)));
        }
        let kind = if e.kind == Kind::Large || e.kind == Kind::Func { e.kind } else { Kind::Tall };
        Piece { tex, kind, inner: None }
    }

    /// A script's argument: one entity (brackets round it taken away).
    fn script(&mut self) -> String {
        match self.peek() {
            Some(c) if self.starts_operand(c) => {
                let e = self.entity();
                let e = self.postfix_marks(e);
                e.arg()
            }
            Some(c) if !c.is_whitespace() => {
                // An operator as the whole script (x^+, x^*).
                self.at += 1;
                op_tex(c)
            }
            _ => String::new(),
        }
    }

    /// Only the accents after an entity (a script's argument keeps its own scripts out).
    fn postfix_marks(&mut self, mut e: Piece) -> Piece {
        while let Some(c) = self.peek() {
            let Some(cmd) = MARKS.iter().find(|(m, _)| *m == c).map(|(_, n)| *n) else { break };
            self.at += 1;
            e = Piece::plain(format!("\\{cmd}{}", group(&e.arg())));
        }
        e
    }

    fn entity(&mut self) -> Piece {
        // (Signs inside signs, thousands deep: the rest as text.)
        if self.depth > 60 {
            let rest: String = self.chars[self.at..].iter().collect();
            self.at = self.chars.len();
            return Piece::plain(format!("\\text{{{rest}}}"));
        }
        self.depth += 1;
        let out = self.entity_inner();
        self.depth -= 1;
        out
    }

    fn entity_inner(&mut self) -> Piece {
        let Some(c) = self.peek() else { return Piece::plain(String::new()) };
        // A number.
        if c.is_ascii_digit() || c == '.' {
            let mut n = String::new();
            while let Some(d) = self.peek() {
                if d.is_ascii_digit() || (d == '.' && self.chars.get(self.at + 1).is_some_and(char::is_ascii_digit)) {
                    n.push(d);
                    self.at += 1;
                } else {
                    break;
                }
            }
            return Piece::plain(n);
        }
        // A function name (sin, lim …), else one letter.
        if c.is_ascii_alphabetic() {
            let mut j = self.at;
            while self.chars.get(j).is_some_and(char::is_ascii_alphabetic) {
                j += 1;
            }
            let word: String = self.chars[self.at..j].iter().collect();
            // The longest function name the word starts with, when what follows it is not a letter.
            if math::function_kind(&word).is_some() {
                self.at = j;
                if self.peek() == Some('\u{2061}') {
                    self.at += 1;
                }
                return Piece { tex: format!("\\{word}"), kind: Kind::Func, inner: None };
            }
            if self.chars.get(j) == Some(&'\u{2061}') && word.len() > 1 {
                self.at = j + 1;
                return Piece { tex: format!("\\operatorname{{{word}}}"), kind: Kind::Func, inner: None };
            }
            self.at += 1;
            return Piece::plain(c.to_string());
        }
        if c == '\\' {
            // A TeX command kept as it is.
            self.at += 1;
            let mut name = String::from("\\");
            while let Some(d) = self.peek().filter(char::is_ascii_alphabetic) {
                name.push(d);
                self.at += 1;
            }
            if name.len() == 1 {
                if let Some(d) = self.peek() {
                    name.push(d);
                    self.at += 1;
                }
            }
            return Piece::plain(name + " ");
        }
        if c == '"' {
            self.at += 1;
            let mut s = String::new();
            while let Some(d) = self.peek() {
                self.at += 1;
                if d == '"' {
                    break;
                }
                s.push(d);
            }
            return Piece::plain(format!("\\text{{{s}}}"));
        }
        if LARGE.contains(c) {
            self.at += 1;
            let name = math::large_name(&c.to_string()).unwrap_or("sum");
            return Piece { tex: format!("\\{name}"), kind: Kind::Large, inner: None };
        }
        if "√∛∜".contains(c) {
            self.at += 1;
            let index = match c {
                '∛' => Some("3".to_string()),
                '∜' => Some("4".to_string()),
                _ => None,
            };
            let (index, body) = if self.peek() == Some('(') {
                self.at += 1;
                let first = join(&self.expr(")&"));
                if self.peek() == Some('&') {
                    self.at += 1;
                    let body = join(&self.expr(")"));
                    if self.peek() == Some(')') {
                        self.at += 1;
                    }
                    (Some(first), body)
                } else {
                    if self.peek() == Some(')') {
                        self.at += 1;
                    }
                    (index, first)
                }
            } else {
                let e = self.entity();
                let e = self.postfix(e);
                (index, e.arg())
            };
            let tex = match index {
                Some(n) => format!("\\sqrt[{}]{}", n.trim(), group(&body)),
                None => format!("\\sqrt{}", group(&body)),
            };
            return Piece { tex, kind: Kind::Tall, inner: None };
        }
        if c == '■' || c == '█' {
            self.at += 1;
            let rows = self.rows();
            let env = if c == '█' { "aligned" } else { "matrix" };
            return Piece { tex: format!("\\begin{{{env}}}{rows}\\end{{{env}}}"), kind: if c == '█' { Kind::Tall } else { Kind::Matrix }, inner: None };
        }
        if "¯▁⏞⏟".contains(c) {
            self.at += 1;
            let e = self.entity();
            let cmd = match c {
                '¯' => "overline",
                '▁' => "underline",
                '⏞' => "overbrace",
                _ => "underbrace",
            };
            return Piece { tex: format!("\\{cmd}{}", group(&e.arg())), kind: Kind::Tall, inner: None };
        }
        if OPENERS.contains(c) {
            return self.bracket();
        }
        // A letter-like sign or any other letter.
        self.at += 1;
        Piece::plain(math::tex_char(c).unwrap_or_else(|| c.to_string()))
    }

    /// `(a&b@c&d)` after ■: TeX rows.
    fn rows(&mut self) -> String {
        if self.peek() != Some('(') {
            return String::new();
        }
        self.at += 1;
        let mut rows: Vec<Vec<String>> = vec![Vec::new()];
        loop {
            let cell = join(&self.expr(")"));
            rows.last_mut().unwrap().push(cell.trim().to_string());
            match self.peek() {
                Some('&') => self.at += 1,
                Some('@') => {
                    self.at += 1;
                    rows.push(Vec::new());
                }
                Some(')') => {
                    self.at += 1;
                    break;
                }
                // A closer of another kind ends it too.
                Some(_) if self.at < self.chars.len() => {
                    self.at += 1;
                    break;
                }
                _ => break,
            }
        }
        rows.iter().map(|r| r.join(" & ")).collect::<Vec<_>>().join(" \\\\ ")
    }

    fn bracket(&mut self) -> Piece {
        let open = self.peek().unwrap_or('(');
        self.at += 1;
        let pieces = self.expr(if "|‖".contains(open) { "|" } else { "" });
        let close = match self.peek() {
            Some(c) if CLOSERS.contains(c) => {
                self.at += 1;
                c
            }
            _ => '┤',
        };
        let inner = join(&pieces);
        if open == '〖' {
            return Piece { tex: group(&inner), kind: Kind::Paren, inner: Some(inner) };
        }
        // A matrix or a binomial in brackets: theirs.
        if pieces.len() == 1 && pieces[0].kind == Kind::Matrix {
            let env = match (open, close) {
                ('(', ')') => "pmatrix",
                ('[', ']') => "bmatrix",
                ('{', '}') => "Bmatrix",
                ('|', '|') => "vmatrix",
                ('‖', '‖') => "Vmatrix",
                ('{', '┤') => "cases",
                _ => "",
            };
            if !env.is_empty() {
                let tex = pieces[0].tex.replace("{matrix}", &format!("{{{env}}}"));
                return Piece { tex, kind: Kind::Tall, inner: None };
            }
        }
        if pieces.len() == 1 && pieces[0].kind == Kind::Binom && open == '(' && close == ')' {
            return Piece { tex: pieces[0].tex.clone(), kind: Kind::Tall, inner: None };
        }
        let tall = pieces.iter().any(|p| !matches!(p.kind, Kind::Plain | Kind::Paren | Kind::Func));
        if tall || open == '├' || close == '┤' {
            return Piece { tex: format!("\\left{}{}\\right{}", delim(open), inner, delim(close)), kind: Kind::Tall, inner: Some(inner) };
        }
        let kind = if open == '(' && close == ')' { Kind::Paren } else { Kind::Plain };
        Piece { tex: format!("{}{}{}", delim(open), inner, delim(close)), kind, inner: Some(inner) }
    }
}

// ───────────────────────── TeX → UnicodeMath

/// TeX → UnicodeMath.
pub fn from_tex(tex: &str) -> String {
    let mut out = String::new();
    write(&math::parse(tex), &mut out);
    out.trim().to_string()
}

fn is_entity(node: &Node) -> bool {
    match node {
        Node::Ident(s) => s.chars().count() == 1,
        Node::Number(_) | Node::Fenced { .. } | Node::Sqrt { .. } | Node::Table { .. } | Node::Text(_) => true,
        Node::Accent { .. } => true,
        Node::Row(items) => items.len() == 1 && is_entity(&items[0]),
        _ => false,
    }
}

/// An argument: as it is when one entity, else in brackets.
fn arg(node: &Node, out: &mut String) {
    if is_entity(node) {
        write(node, out);
    } else {
        out.push('(');
        write(node, out);
        out.push(')');
    }
}

fn is_large_base(node: &Node) -> bool {
    matches!(node, Node::Op { large: true, .. } | Node::Func { .. })
}

/// Whether a space must stand between two items so they are read back apart.
fn apart(prev: &Node, next: &Node) -> bool {
    let operand = |n: &Node| !matches!(n, Node::Op { large: false, .. } | Node::Space(_));
    match prev {
        Node::Frac { .. } | Node::Skew { .. } => operand(next),
        Node::Func { .. } => true,
        Node::Op { large: true, .. } => true,
        Node::Scripts { base, .. } if is_large_base(base) => true,
        _ => false,
    }
}

fn combining(mark: &str) -> Option<char> {
    Some(match mark {
        "^" => '\u{302}',
        "→" => '\u{20d7}',
        "←" => '\u{20d6}',
        "↔" => '\u{20e1}',
        "˙" => '\u{307}',
        "¨" => '\u{308}',
        "~" => '\u{303}',
        "ˇ" => '\u{30c}',
        "˘" => '\u{306}',
        "´" => '\u{301}',
        "`" => '\u{300}',
        "˚" => '\u{30a}',
        "⃛" => '\u{20db}',
        _ => return None,
    })
}

fn write(node: &Node, out: &mut String) {
    match node {
        Node::Row(items) => {
            for (i, item) in items.iter().enumerate() {
                if i > 0 && apart(&items[i - 1], item) && !out.ends_with(' ') {
                    out.push(' ');
                }
                write(item, out);
            }
        }
        Node::Ident(s) => out.push_str(s),
        Node::Number(n) => out.push_str(n),
        Node::Op { text, .. } => match text.as_str() {
            "−" => out.push('-'),
            // A slash typed as it is: the linear fraction sign (a plain one would stack).
            "/" => out.push('∕'),
            "′" => out.push('′'),
            other => out.push_str(other),
        },
        Node::Func { name, .. } => {
            out.push_str(name);
            if math::function_kind(name).is_none() {
                out.push('\u{2061}');
            }
        }
        Node::Text(s) => {
            out.push('"');
            out.push_str(s);
            out.push('"');
        }
        Node::Frac { num, den, bar } => {
            arg(num, out);
            out.push(if *bar { '/' } else { '¦' });
            arg(den, out);
        }
        Node::Skew { num, den } => {
            arg(num, out);
            out.push('⁄');
            arg(den, out);
        }
        Node::Stack { body, over, under } => {
            arg(body, out);
            if let Some(u) = under {
                out.push('┬');
                arg(u, out);
            }
            if let Some(o) = over {
                out.push('┴');
                arg(o, out);
            }
        }
        Node::Sqrt { index, body } => match index {
            Some(i) => {
                out.push_str("√(");
                write(i, out);
                out.push('&');
                write(body, out);
                out.push(')');
            }
            None => {
                out.push('√');
                arg(body, out);
            }
        },
        Node::Scripts { base, sub, sup } => {
            if is_entity(base) || is_large_base(base) || matches!(**base, Node::Row(ref v) if v.is_empty()) {
                write(base, out);
            } else {
                out.push('〖');
                write(base, out);
                out.push('〗');
            }
            if let Some(s) = sub {
                out.push('_');
                arg(s, out);
            }
            if let Some(s) = sup {
                if matches!(**s, Node::Op { ref text, .. } if text.starts_with('′')) && sub.is_none() {
                    write(s, out);
                } else {
                    out.push('^');
                    arg(s, out);
                }
            }
        }
        Node::Fenced { open, body, close } => {
            out.push_str(if open.is_empty() { "├" } else { open });
            write(body, out);
            out.push_str(if close.is_empty() { "┤" } else { close });
        }
        Node::Accent { body, mark, over } => {
            let bar = match (mark.as_str(), over) {
                ("‾", true) => Some('¯'),
                ("‾" | "_", false) => Some('▁'),
                ("⏞", _) => Some('⏞'),
                ("⏟", _) => Some('⏟'),
                _ => None,
            };
            if let Some(b) = bar {
                out.push(b);
                out.push('(');
                write(body, out);
                out.push(')');
                return;
            }
            arg(body, out);
            if let Some(c) = combining(mark) {
                out.push(c);
            }
        }
        Node::Table { rows, open, close, left_aligned } => {
            let sign = if *left_aligned && open.is_empty() { '█' } else { '■' };
            let body: Vec<String> = rows
                .iter()
                .map(|r| {
                    r.iter()
                        .map(|c| {
                            let mut s = String::new();
                            write(c, &mut s);
                            s
                        })
                        .collect::<Vec<_>>()
                        .join("&")
                })
                .collect();
            let inner = format!("{sign}({})", body.join("@"));
            if open.is_empty() && close.is_empty() {
                out.push_str(&inner);
            } else {
                out.push_str(open);
                out.push_str(&inner);
                out.push_str(if close.is_empty() { "┤" } else { close });
            }
        }
        Node::Space(w) => out.push(if *w < 0.0 {
            return;
        } else if *w < 0.2 {
            '\u{2009}'
        } else if *w < 0.25 {
            '\u{205f}'
        } else if *w < 0.3 {
            '\u{2004}'
        } else if *w < 0.9 {
            '\u{2005}'
        } else if *w < 1.8 {
            '\u{2003}'
        } else {
            '\u{2001}'
        }),
        Node::Error(s) => out.push_str(s),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The formula as MathML shows it, spacing and bracket sizes aside.
    fn shown(tex: &str) -> String {
        let m = math::to_mathml(tex, false);
        let m = &m[m.find('>').unwrap()..];
        m.replace(" stretchy=\"true\" fence=\"true\"", "").replace(" stretchy=\"false\"", "").replace("<mrow>", "").replace("</mrow>", "")
    }

    #[test]
    fn linear_input_becomes_tex() {
        for (linear, tex) in [
            ("a/b", r"\frac{a}{b}"),
            ("x^2", "x^{2}"),
            ("x_i^2", "x_{i}^{2}"),
            ("(a+b)/c", r"\frac{a+b}{c}"),
            ("1/2+x", r"\frac{1}{2}+x"),
            ("√(x+1)", r"\sqrt{x+1}"),
            ("√(3&x)", r"\sqrt[3]{x}"),
            ("∛x", r"\sqrt[3]{x}"),
            ("a⁄b", r"\sfrac{a}{b}"),
            ("a∕b", "{a}/{b}"),
            ("(n¦k)", r"\binom{n}{k}"),
            ("\\alpha+\\beta", r"\alpha +\beta"),
            ("x<=y", r"x\le y"),
            ("\"if \"x", r"\text{if }x"),
            ("(■(a&b@c&d))", r"\begin{pmatrix}a & b \\ c & d\end{pmatrix}"),
            ("{■(1&x>0@0&x≤0)┤", r"\begin{cases}1 & x>0 \\ 0 & x\le 0\end{cases}"),
            ("x̂", r"\hat{x}"),
            ("¯(AB)", r"\overline{AB}"),
            ("→┴f", r"\overset{f}{\to}"),
            ("sin x", r"\sin x"),
        ] {
            assert_eq!(to_tex(linear), tex, "{linear}");
        }
        // Big operators: their limits and what follows.
        assert_eq!(shown(&to_tex("∑_(i=1)^n▒i^2")), shown(r"\sum_{i=1}^{n}i^{2}"));
        assert_eq!(shown(&to_tex("∫_0^1 x dx")), shown(r"\int_{0}^{1}x dx"));
        assert_eq!(shown(&to_tex("lim_(x→0) (sin x)/x")), shown(r"\lim_{x\to 0}\frac{\sin x}{x}"));
        assert_eq!(shown(&to_tex("(a/b)^2")), shown(r"\left(\frac{a}{b}\right)^{2}"));
    }

    #[test]
    fn tex_comes_back_from_its_linear_form() {
        for tex in [
            r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}",
            r"a^2 + b^2 = c^2",
            r"e^{i\pi} + 1 = 0",
            r"\sum_{k=1}^{n} k = \frac{n(n+1)}{2}",
            r"\int_{a}^{b} f(x)\,dx = F(b) - F(a)",
            r"\lim_{x \to 0} \frac{\sin x}{x} = 1",
            r"\begin{pmatrix} a & b \\ c & d \end{pmatrix}",
            r"\begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}",
            r"\vec{F} = m\vec{a}",
            r"\binom{n}{k}",
            r"\sqrt[3]{x+1}",
            r"\overline{AB} + \underline{x}",
            r"\sfrac{1}{2}",
            r"\overset{def}{=}",
            r"\left( \frac{a}{b} \right)^2",
            r"\text{if } x_1",
            r"\sin^2\theta + \cos^2\theta = 1",
            r"f'(x)",
            r"\begin{aligned} x &= 1 \\ y &= 2 \end{aligned}",
        ] {
            let linear = from_tex(tex);
            let back = to_tex(&linear);
            assert_eq!(shown(&back), shown(tex), "{tex} → {linear} → {back}");
            // And the linear form is stable.
            assert_eq!(from_tex(&back), linear, "{tex}");
        }
    }

    #[test]
    fn odd_input_does_not_stop_it() {
        for s in ["", "(", ")", "/", "^", "_", "√", "■(", "■(a&", "∑_", "\"", "\\", "\\unknown x", "((((", "a/", "/b", "x^^", "┴", "|x", "‖", "{┤", "▒", "@&"] {
            to_tex(s);
        }
        to_tex(&"(".repeat(5000));
        to_tex(&"√".repeat(5000));
        to_tex(&"x^".repeat(3000));
    }
}
