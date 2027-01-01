//! Formula tokens.

use crate::value::ErrKind;

#[derive(Debug, Clone, PartialEq)]
pub enum Tok {
    Num(f64, String),
    Str(String),
    /// Identifier-like run: names, cell refs, `$A$1`, `$3`, function names, sheet names.
    Ident(String),
    /// `'quoted sheet'` (must be followed by `!`).
    Quoted(String),
    Err(ErrKind),
    /// `#` right after a reference (spill).
    Hash,
    /// `[…]` of a structured reference: the text between the outer brackets.
    Struct(String),
    Op(&'static str),
    LParen,
    RParen,
    LBrace,
    RBrace,
    Comma,
    Semi,
    Colon,
    Bang,
    /// White space between two references (the intersection operator).
    Space,
}

fn ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '.' || c == '$' || c == '\\' || c == '?'
}

pub fn lex(text: &str) -> Result<Vec<Tok>, String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            while i < chars.len() && chars[i].is_whitespace() {
                i += 1;
            }
            let after = matches!(out.last(), Some(Tok::Ident(_) | Tok::RParen | Tok::Hash | Tok::Struct(_)));
            // (`A1:B2 (C1,D1)` and `$A$1 (…)` share cells; `LOG10 (…)` is a function.)
            let word = matches!(out.last(), Some(Tok::Ident(n)) if !n.contains('$')) && !matches!(out.iter().rev().nth(1), Some(Tok::Colon));
            let before = chars.get(i).is_some_and(|&n| (ident_char(n) && !n.is_ascii_digit()) || n == '\'' || (n == '(' && !word));
            if after && before {
                out.push(Tok::Space);
            }
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && chars.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                i += 1;
            }
            // Exponent.
            if i < chars.len() && (chars[i] == 'e' || chars[i] == 'E') {
                let mut j = i + 1;
                if j < chars.len() && (chars[j] == '+' || chars[j] == '-') {
                    j += 1;
                }
                if j < chars.len() && chars[j].is_ascii_digit() {
                    while j < chars.len() && chars[j].is_ascii_digit() {
                        j += 1;
                    }
                    i = j;
                }
            }
            let s: String = chars[start..i].iter().collect();
            let n: f64 = s.parse().map_err(|_| format!("bad number {s}"))?;
            out.push(Tok::Num(n, s));
            continue;
        }
        match c {
            '"' => {
                let mut s = String::new();
                i += 1;
                loop {
                    if i >= chars.len() {
                        return Err("unterminated string".into());
                    }
                    if chars[i] == '"' {
                        if chars.get(i + 1) == Some(&'"') {
                            s.push('"');
                            i += 2;
                            continue;
                        }
                        i += 1;
                        break;
                    }
                    s.push(chars[i]);
                    i += 1;
                }
                out.push(Tok::Str(s));
            }
            '\'' => {
                let mut s = String::new();
                i += 1;
                loop {
                    if i >= chars.len() {
                        return Err("unterminated sheet name".into());
                    }
                    if chars[i] == '\'' {
                        if chars.get(i + 1) == Some(&'\'') {
                            s.push('\'');
                            i += 2;
                            continue;
                        }
                        i += 1;
                        break;
                    }
                    s.push(chars[i]);
                    i += 1;
                }
                out.push(Tok::Quoted(s));
            }
            '#' => {
                // The spill operator right after a reference; otherwise an error literal.
                if matches!(out.last(), Some(Tok::Ident(_)) | Some(Tok::RParen)) {
                    out.push(Tok::Hash);
                    i += 1;
                    continue;
                }
                let rest: String = chars[i..].iter().take(8).collect::<String>().to_ascii_uppercase();
                let found = ErrKind::ALL.into_iter().find(|e| rest.starts_with(e.text()));
                match found {
                    Some(e) => {
                        out.push(Tok::Err(e));
                        i += e.text().chars().count();
                    }
                    None => return Err("bad error literal".into()),
                }
            }
            '+' => {
                out.push(Tok::Op("+"));
                i += 1;
            }
            '-' => {
                out.push(Tok::Op("-"));
                i += 1;
            }
            '*' => {
                out.push(Tok::Op("*"));
                i += 1;
            }
            '/' => {
                out.push(Tok::Op("/"));
                i += 1;
            }
            '^' => {
                out.push(Tok::Op("^"));
                i += 1;
            }
            '&' => {
                out.push(Tok::Op("&"));
                i += 1;
            }
            '%' => {
                out.push(Tok::Op("%"));
                i += 1;
            }
            '=' => {
                out.push(Tok::Op("="));
                i += 1;
            }
            '<' => {
                if chars.get(i + 1) == Some(&'>') {
                    out.push(Tok::Op("<>"));
                    i += 2;
                } else if chars.get(i + 1) == Some(&'=') {
                    out.push(Tok::Op("<="));
                    i += 2;
                } else {
                    out.push(Tok::Op("<"));
                    i += 1;
                }
            }
            '>' => {
                if chars.get(i + 1) == Some(&'=') {
                    out.push(Tok::Op(">="));
                    i += 2;
                } else {
                    out.push(Tok::Op(">"));
                    i += 1;
                }
            }
            '(' => {
                out.push(Tok::LParen);
                i += 1;
            }
            ')' => {
                out.push(Tok::RParen);
                i += 1;
            }
            '{' => {
                out.push(Tok::LBrace);
                i += 1;
            }
            '}' => {
                out.push(Tok::RBrace);
                i += 1;
            }
            ',' => {
                out.push(Tok::Comma);
                i += 1;
            }
            ';' => {
                out.push(Tok::Semi);
                i += 1;
            }
            ':' => {
                out.push(Tok::Colon);
                i += 1;
            }
            '!' => {
                out.push(Tok::Bang);
                i += 1;
            }
            '[' => {
                let mut depth = 0;
                let mut s = String::new();
                i += 1;
                loop {
                    let Some(&ch) = chars.get(i) else { return Err("unterminated [".into()) };
                    if ch == '\'' {
                        s.push(ch);
                        if let Some(&n) = chars.get(i + 1) {
                            s.push(n);
                        }
                        i += 2;
                        continue;
                    }
                    if ch == '[' {
                        depth += 1;
                    } else if ch == ']' {
                        if depth == 0 {
                            i += 1;
                            break;
                        }
                        depth -= 1;
                    }
                    s.push(ch);
                    i += 1;
                }
                out.push(Tok::Struct(s));
            }
            '@' => {
                out.push(Tok::Op("@"));
                i += 1;
            }
            '~' => {
                // Another spelling of the union operator (OpenFormula).
                out.push(Tok::Op("~"));
                i += 1;
            }
            c if ident_char(c) => {
                let start = i;
                while i < chars.len() && ident_char(chars[i]) {
                    i += 1;
                }
                out.push(Tok::Ident(chars[start..i].iter().collect()));
            }
            _ => return Err(format!("unexpected character '{c}'")),
        }
    }
    Ok(out)
}
