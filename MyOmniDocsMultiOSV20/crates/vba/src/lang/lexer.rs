//! Source text → tokens. Words stay words (the parser decides what is a keyword); a line end is a
//! token; a line ending in ` _` goes on. `#If … #Else … #End If` is settled here.

use super::SyntaxError;
use crate::run::dates;

#[derive(Debug, Clone, PartialEq)]
pub enum Tok {
    /// A word and its type character (`$ % & ! # @ ^`), if any.
    Word(String, Option<char>),
    Str(String),
    /// A number with the type its text or suffix gives.
    Int(i64, Option<char>),
    Num(f64, Option<char>),
    Date(f64),
    /// `[A1:B2]`: the text between the brackets.
    Bracket(String),
    /// An operator or punctuation.
    Op(&'static str),
    /// End of a line (also the end of the text).
    Eol,
}

#[derive(Debug, Clone)]
pub struct Token {
    pub tok: Tok,
    pub line: u32,
    /// White space stood before it.
    pub space: bool,
}

const OPS: [&str; 26] = ["<>", "<=", ">=", "=<", "=>", "><", ":=", "+", "-", "*", "/", "\\", "^", "&", "=", "<", ">", "(", ")", ",", ".", ";", ":", "!", "#", "?"];

/// Constants `#If` may ask about, besides the module's own `#Const` ones.
const CONDITIONS: [(&str, i64); 8] = [("vba7", -1), ("vba6", -1), ("win64", -1), ("win32", -1), ("win16", 0), ("mac", 0), ("true", -1), ("false", 0)];

pub fn lex(source: &str) -> Result<Vec<Token>, SyntaxError> {
    let mut out: Vec<Token> = Vec::new();
    let mut consts: Vec<(String, i64)> = CONDITIONS.iter().map(|(n, v)| (n.to_string(), *v)).collect();
    // One entry per open #If: (this branch is read, a branch was already read, the outside is read).
    let mut branches: Vec<(bool, bool, bool)> = Vec::new();
    let chars: Vec<char> = source.chars().collect();
    let mut at = 0;
    let mut line = 1u32;
    let mut line_start = true;
    while at < chars.len() {
        if line_start {
            line_start = false;
            let end = (at..chars.len()).find(|&i| chars[i] == '\n').unwrap_or(chars.len());
            let text: String = chars[at..end].iter().collect();
            let t = text.trim();
            let lower = t.to_ascii_lowercase();
            let active = branches.last().is_none_or(|b| b.0);
            let mut skip = !active;
            if let Some(rest) = lower.strip_prefix('#').map(str::trim_start).filter(|r| ["if", "elseif", "else", "end", "const"].iter().any(|k| r.split(|c: char| !c.is_alphanumeric()).next() == Some(k))) {
                skip = true;
                if let Some(cond) = rest.strip_prefix("if") {
                    let hold = active && condition(cond, &consts, line)?;
                    branches.push((hold, hold, active));
                } else if let Some(cond) = rest.strip_prefix("elseif") {
                    let b = branches.last_mut().ok_or_else(|| SyntaxError::new(line, "#ElseIf without #If"))?;
                    let hold = b.2 && !b.1 && condition(cond, &consts, line)?;
                    *b = (hold, b.1 || hold, b.2);
                } else if rest.starts_with("else") {
                    let b = branches.last_mut().ok_or_else(|| SyntaxError::new(line, "#Else without #If"))?;
                    *b = (b.2 && !b.1, true, b.2);
                } else if rest.starts_with("end") {
                    branches.pop().ok_or_else(|| SyntaxError::new(line, "#End If without #If"))?;
                } else if let Some((name, value)) = rest.strip_prefix("const").and_then(|r| r.split_once('=')).filter(|_| active) {
                    let v = condition_value(value, &consts, line)?;
                    consts.push((name.trim().to_string(), v));
                }
            }
            if skip {
                out.push(Token { tok: Tok::Eol, line, space: false });
                at = end + 1;
                line += 1;
                line_start = true;
                continue;
            }
        }
        let c = chars[at];
        let space = at > 0 && chars[at - 1].is_whitespace();
        if c == '\n' {
            out.push(Token { tok: Tok::Eol, line, space });
            line += 1;
            at += 1;
            line_start = true;
            continue;
        }
        if c.is_whitespace() || c == '\u{feff}' {
            at += 1;
            continue;
        }
        if c == '_' {
            // A line goes on: only white space may follow.
            let mut i = at + 1;
            while i < chars.len() && chars[i] != '\n' && chars[i].is_whitespace() {
                i += 1;
            }
            if i >= chars.len() || chars[i] == '\n' {
                at = i + 1;
                line += 1;
                continue;
            }
            return Err(SyntaxError::new(line, "unexpected _"));
        }
        if c == '\'' {
            at = skip_comment(&chars, at, &mut line);
            continue;
        }
        if c == '"' {
            let mut text = String::new();
            at += 1;
            loop {
                match chars.get(at) {
                    None | Some('\n') => return Err(SyntaxError::new(line, "a text without its closing quote")),
                    Some('"') if chars.get(at + 1) == Some(&'"') => {
                        text.push('"');
                        at += 2;
                    }
                    Some('"') => {
                        at += 1;
                        break;
                    }
                    Some(&ch) => {
                        text.push(ch);
                        at += 1;
                    }
                }
            }
            if text.ends_with('\r') {
                text.pop();
            }
            out.push(Token { tok: Tok::Str(text), line, space });
            continue;
        }
        if c == '[' {
            let end = (at + 1..chars.len()).take_while(|&i| chars[i] != '\n').find(|&i| chars[i] == ']').ok_or_else(|| SyntaxError::new(line, "[ without ]"))?;
            out.push(Token { tok: Tok::Bracket(chars[at + 1..end].iter().collect()), line, space });
            at = end + 1;
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && chars.get(at + 1).is_some_and(|d| d.is_ascii_digit()) && !after_value(&out, space)) {
            let (tok, next) = number(&chars, at, line)?;
            out.push(Token { tok, line, space });
            at = next;
            continue;
        }
        if c == '&' && matches!(chars.get(at + 1), Some('h' | 'H' | 'o' | 'O')) {
            let hex = matches!(chars[at + 1], 'h' | 'H');
            let radix = if hex { 16 } else { 8 };
            let mut i = at + 2;
            let from = i;
            while i < chars.len() && chars[i].is_digit(radix) {
                i += 1;
            }
            if i > from {
                let digits: String = chars[from..i].iter().collect();
                let raw = u64::from_str_radix(&digits, radix).map_err(|_| SyntaxError::new(line, "number too large"))?;
                let suffix = chars.get(i).copied().filter(|s| matches!(s, '&' | '%' | '^'));
                // Four digits are an Integer, so &HFFFF is -1; eight a Long.
                let v = match suffix {
                    Some('&') => raw as u32 as i32 as i64,
                    Some('^') => raw as i64,
                    _ if raw <= 0xFFFF => raw as u16 as i16 as i64,
                    _ if raw <= 0xFFFF_FFFF => raw as u32 as i32 as i64,
                    _ => raw as i64,
                };
                out.push(Token { tok: Tok::Int(v, suffix), line, space });
                at = i + suffix.is_some() as usize;
                continue;
            }
        }
        if c == '#' {
            // A date literal, when a closing # follows and the text between is a date.
            let end = (at + 1..chars.len()).take_while(|&i| chars[i] != '\n').find(|&i| chars[i] == '#');
            if let Some(end) = end {
                let text: String = chars[at + 1..end].iter().collect();
                if text.chars().any(|c| c.is_ascii_digit()) {
                    if let Some(d) = dates::parse(text.trim(), 2000, "en") {
                        out.push(Token { tok: Tok::Date(d), line, space });
                        at = end + 1;
                        continue;
                    }
                }
            }
        }
        if c.is_alphabetic() {
            let mut i = at;
            while i < chars.len() && (chars[i].is_alphanumeric() || chars[i] == '_') {
                i += 1;
            }
            let word: String = chars[at..i].iter().collect();
            if word.eq_ignore_ascii_case("rem") && out.last().is_none_or(|t| matches!(t.tok, Tok::Eol | Tok::Op(":"))) {
                at = skip_comment(&chars, i, &mut line);
                continue;
            }
            // A type character belongs to the word when what follows cannot start an operand.
            let mut suffix = None;
            if let Some(&s) = chars.get(i) {
                let next = chars.get(i + 1).copied().unwrap_or('\n');
                let ends = !(next.is_alphanumeric() || next == '_' || next == '"');
                if matches!(s, '$' | '%' | '@' | '^') && ends || matches!(s, '#') && ends || s == '&' && ends && (!next.is_whitespace() || chars[i + 1..].iter().find(|c| !matches!(c, ' ' | '\t' | '\r')).is_none_or(|c| matches!(c, '\n' | '\'' | ':' | ',' | ')'))) || s == '!' && ends && !next.is_whitespace() && next != '[' {
                    suffix = Some(s);
                }
                if s == '&' && next == ' ' && matches!(chars.get(i + 2), Some('=' | 'A' | 'a')) && matches!(prev_word(&out).as_deref(), Some("dim" | "as" | "private" | "public" | "static")) {
                    suffix = Some(s);
                }
            }
            at = i + suffix.is_some() as usize;
            out.push(Token { tok: Tok::Word(word, suffix), line, space });
            continue;
        }
        let two: String = chars[at..(at + 2).min(chars.len())].iter().collect();
        let op = OPS.iter().find(|o| **o == two).or_else(|| OPS.iter().find(|o| o.len() == 1 && o.starts_with(c))).ok_or_else(|| SyntaxError::new(line, &format!("unexpected character {c}")))?;
        at += op.len();
        let op = match *op {
            "=<" => "<=",
            "=>" => ">=",
            "><" => "<>",
            o => o,
        };
        out.push(Token { tok: Tok::Op(op), line, space });
    }
    out.push(Token { tok: Tok::Eol, line, space: false });
    Ok(out)
}

fn prev_word(out: &[Token]) -> Option<String> {
    match &out.last()?.tok {
        Tok::Word(w, _) => Some(w.to_ascii_lowercase()),
        _ => None,
    }
}

/// A `.5` right after a value is a member access typo, not a number.
fn after_value(out: &[Token], space: bool) -> bool {
    !space && matches!(out.last().map(|t| &t.tok), Some(Tok::Word(..) | Tok::Op(")") | Tok::Bracket(_)))
}

/// Skips a comment up to the line end; one that ends in ` _` goes on over the next line.
fn skip_comment(chars: &[char], mut at: usize, line: &mut u32) -> usize {
    loop {
        let end = (at..chars.len()).find(|&i| chars[i] == '\n').unwrap_or(chars.len());
        let mut k = end;
        while k > at && chars[k - 1].is_whitespace() {
            k -= 1;
        }
        if end < chars.len() && k >= at + 2 && chars[k - 1] == '_' && chars[k - 2].is_whitespace() {
            *line += 1;
            at = end + 1;
            continue;
        }
        return end;
    }
}

fn number(chars: &[char], from: usize, line: u32) -> Result<(Tok, usize), SyntaxError> {
    let mut i = from;
    let mut real = false;
    while i < chars.len() && chars[i].is_ascii_digit() {
        i += 1;
    }
    if chars.get(i) == Some(&'.') {
        real = true;
        i += 1;
        while i < chars.len() && chars[i].is_ascii_digit() {
            i += 1;
        }
    }
    if matches!(chars.get(i), Some('e' | 'E' | 'd' | 'D')) {
        let mut k = i + 1;
        if matches!(chars.get(k), Some('+' | '-')) {
            k += 1;
        }
        if chars.get(k).is_some_and(|c| c.is_ascii_digit()) {
            real = true;
            while k < chars.len() && chars[k].is_ascii_digit() {
                k += 1;
            }
            i = k;
        }
    }
    let text: String = chars[from..i].iter().collect::<String>().replace(['d', 'D'], "e");
    let suffix = chars.get(i).copied().filter(|s| matches!(s, '%' | '&' | '!' | '#' | '@' | '^'));
    // 1&"x" is a join, not a Long.
    let suffix = suffix.filter(|s| *s != '&' || !chars.get(i + 1).is_some_and(|n| n.is_alphanumeric() || *n == '"' || *n == '('));
    let end = i + suffix.is_some() as usize;
    if !real && !matches!(suffix, Some('!' | '#' | '@')) {
        if let Ok(n) = text.parse::<i64>() {
            return Ok((Tok::Int(n, suffix), end));
        }
    }
    let n: f64 = text.parse().map_err(|_| SyntaxError::new(line, "bad number"))?;
    Ok((Tok::Num(n, suffix), end))
}

fn condition(text: &str, consts: &[(String, i64)], line: u32) -> Result<bool, SyntaxError> {
    let text = text.split('\'').next().unwrap_or("").trim();
    let text = text.strip_suffix("then").unwrap_or(text);
    Ok(condition_value(text, consts, line)? != 0)
}

/// The small expressions of `#If`: names, numbers, Not / And / Or / Xor, comparisons, parentheses.
fn condition_value(text: &str, consts: &[(String, i64)], line: u32) -> Result<i64, SyntaxError> {
    let text = text.split('\'').next().unwrap_or("");
    let mut words: Vec<String> = Vec::new();
    let mut cur = String::new();
    for c in text.chars() {
        if c.is_alphanumeric() || c == '_' {
            cur.push(c.to_ascii_lowercase());
            continue;
        }
        if !cur.is_empty() {
            words.push(std::mem::take(&mut cur));
        }
        if !c.is_whitespace() {
            match words.last_mut() {
                Some(w) if matches!((w.as_str(), c), ("<", '>' | '=') | (">", '=')) => w.push(c),
                _ => words.push(c.to_string()),
            }
        }
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    let mut p = Cond { words: &words, at: 0, consts };
    let v = p.binary(0).ok_or_else(|| SyntaxError::new(line, "bad #If condition"))?;
    if p.at < words.len() {
        return Err(SyntaxError::new(line, "bad #If condition"));
    }
    Ok(v)
}

struct Cond<'a> {
    words: &'a [String],
    at: usize,
    consts: &'a [(String, i64)],
}

impl Cond<'_> {
    fn binary(&mut self, level: u8) -> Option<i64> {
        if level == 4 {
            return self.unary();
        }
        let mut left = self.binary(level + 1)?;
        while let Some(w) = self.words.get(self.at) {
            let f: fn(i64, i64) -> i64 = match (level, w.as_str()) {
                (0, "or") => |a, b| a | b,
                (0, "xor") => |a, b| a ^ b,
                (1, "and") => |a, b| a & b,
                (3, "=") => |a, b| -((a == b) as i64),
                (3, "<>") => |a, b| -((a != b) as i64),
                (3, ">") => |a, b| -((a > b) as i64),
                (3, "<") => |a, b| -((a < b) as i64),
                (3, ">=") => |a, b| -((a >= b) as i64),
                (3, "<=") => |a, b| -((a <= b) as i64),
                _ => break,
            };
            self.at += 1;
            let right = self.binary(level + 1)?;
            left = f(left, right);
        }
        Some(left)
    }
    fn unary(&mut self) -> Option<i64> {
        let w = self.words.get(self.at)?.clone();
        self.at += 1;
        match w.as_str() {
            "not" => Some(!self.binary(3)?),
            "-" => Some(-self.unary()?),
            "(" => {
                let v = self.binary(0)?;
                self.at += 1;
                Some(v)
            }
            w => Some(w.parse().ok().unwrap_or_else(|| self.consts.iter().rev().find(|(n, _)| n == w).map_or(0, |(_, v)| *v))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn toks(s: &str) -> Vec<Tok> {
        lex(s).unwrap().into_iter().map(|t| t.tok).filter(|t| *t != Tok::Eol).collect()
    }

    #[test]
    fn words_numbers_texts() {
        assert_eq!(toks("a$ = \"say \"\"hi\"\"\" & 12& + 1.5E3 ' note"), [Tok::Word("a".into(), Some('$')), Tok::Op("="), Tok::Str("say \"hi\"".into()), Tok::Op("&"), Tok::Int(12, Some('&')), Tok::Op("+"), Tok::Num(1500.0, None)]);
        assert_eq!(toks("&HFF &HFFFF &HFFFF& &O17"), [Tok::Int(255, None), Tok::Int(-1, None), Tok::Int(65535, Some('&')), Tok::Int(15, None)]);
        assert_eq!(toks("n&\nm& ' note"), [Tok::Word("n".into(), Some('&')), Tok::Word("m".into(), Some('&'))]);
        assert_eq!(toks("x & y"), [Tok::Word("x".into(), None), Tok::Op("&"), Tok::Word("y".into(), None)]);
        assert_eq!(toks("#12/31/2025#"), [Tok::Date(46022.0)]);
        assert_eq!(toks("[A1:B2]"), [Tok::Bracket("A1:B2".into())]);
        assert!(lex("a = \"x").is_err());
    }

    #[test]
    fn lines_go_on() {
        let t = lex("a = 1 + _\n  2\nb = 3 ' c _\n more\nRem x\nc").unwrap();
        let lines: Vec<(u32, bool)> = t.iter().filter(|t| t.tok != Tok::Eol).map(|t| (t.line, t.space)).collect();
        assert_eq!(lines.iter().map(|l| l.0).collect::<Vec<_>>(), [1, 1, 1, 1, 2, 3, 3, 3, 6]);
    }

    #[test]
    fn conditions() {
        let commented = "#If Mac Then 'placeholders\na\n#Else 'the rest\nb\n#End If 'of Mac";
        assert_eq!(lex(commented).unwrap().into_iter().filter(|t| t.tok != Tok::Eol).map(|t| t.tok).collect::<Vec<_>>(), [Tok::Word("b".into(), None)]);
        let src = "#Const Debugging = 0\n#If VBA7 And Not Mac Then\na\n#Else\nb\n#End If\n#If Debugging Then\nc\n#ElseIf Win64 = True Then\nd\n#End If";
        assert_eq!(toks(src), [Tok::Word("a".into(), None), Tok::Word("d".into(), None)]);
    }
}
