//! Cuts a LaTeX source into its pieces.
//!
//! This is not TeX: macros are not carried out. It knows comments, `\verb`, and the environments whose contents are
//! not LaTeX (listings, verbatim, comment), so that nothing inside them is taken for a command.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Command, Open, Close, SquareOpen, SquareClose, Math, Comment, Text, Break, Raw }
#[derive(Clone, Copy, Debug)]
pub struct Token<'a> { pub kind: Kind, pub text: &'a str, pub at: usize }
impl Token<'_> { pub fn end(&self) -> usize { self.at + self.text.len() } }

/// Environments whose contents are kept as they are.
pub const RAW: [&str; 10] = ["verbatim", "verbatim*", "lstlisting", "minted", "comment", "Verbatim", "filecontents", "filecontents*", "luacode", "alltt"];

pub fn lex(s: &str) -> Vec<Token<'_>> {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    macro_rules! push { ($out:expr, $kind:expr, $a:expr, $z:expr) => { $out.push(Token { kind: $kind, text: &s[$a..$z], at: $a }) } }
    while i < b.len() {
        let a = i;
        match b[i] {
            b'\\' => {
                i += 1;
                let Some(c) = s[i..].chars().next() else { push!(out, Kind::Text, a, i); break };
                if c.is_ascii_alphabetic() || c == '@' {
                    while i < b.len() && (b[i].is_ascii_alphabetic() || b[i] == b'@') { i += 1 }
                    if i < b.len() && b[i] == b'*' { i += 1 }
                } else { i += c.len_utf8() }
                let name = &s[a..i];
                push!(out, Kind::Command, a, i);
                if matches!(name, "\\verb" | "\\verb*" | "\\lstinline") {
                    // \verb|…|: whatever stands first also closes it.
                    let mut j = i;
                    if name == "\\lstinline" && b.get(j) == Some(&b'[') { while j < b.len() && b[j] != b']' { j += 1 } j = (j + 1).min(b.len()) }
                    if let Some(d) = s[j..].chars().next().filter(|d| !d.is_whitespace()) {
                        let close = if d == '{' { '}' } else { d };
                        let from = j + d.len_utf8();
                        let line = s[from..].find('\n').map_or(s.len(), |n| from + n);
                        if let Some(n) = s[from..line].find(close) { let z = from + n + close.len_utf8(); push!(out, Kind::Raw, i, z); i = z }
                    }
                } else if name == "\\begin" {
                    if let Some((env, z)) = brace(s, i) { if RAW.contains(&env) {
                        push!(out, Kind::Open, i, i + 1); push!(out, Kind::Text, i + 1, z - 1); push!(out, Kind::Close, z - 1, z);
                        let stop = format!("\\end{{{env}}}");
                        let e = s[z..].find(&stop).map_or(s.len(), |n| z + n);
                        if e > z { push!(out, Kind::Raw, z, e) }
                        i = e;
                    } }
                }
            }
            b'%' => { while i < b.len() && b[i] != b'\n' { i += 1 } push!(out, Kind::Comment, a, i) }
            b'{' => { i += 1; push!(out, Kind::Open, a, i) }
            b'}' => { i += 1; push!(out, Kind::Close, a, i) }
            b'[' => { i += 1; push!(out, Kind::SquareOpen, a, i) }
            b']' => { i += 1; push!(out, Kind::SquareClose, a, i) }
            b'$' => { i += if b.get(i + 1) == Some(&b'$') { 2 } else { 1 }; push!(out, Kind::Math, a, i) }
            b'\n' => { i += 1; let one = i; while i < b.len() && b[i].is_ascii_whitespace() { i += 1 } if s[one..i].contains('\n') { push!(out, Kind::Break, a, i) } else { push!(out, Kind::Text, a, i) } }
            _ => { while i < b.len() && !matches!(b[i], b'\\' | b'%' | b'{' | b'}' | b'[' | b']' | b'$' | b'\n') { i += 1 } push!(out, Kind::Text, a, i) }
        }
    }
    out
}

/// `{words}` at `i` (blanks before it are allowed), without braces inside → the words and the place behind.
pub fn brace(s: &str, i: usize) -> Option<(&str, usize)> {
    let t = s[i..].trim_start_matches([' ', '\t']);
    let a = s.len() - t.len();
    let t = t.strip_prefix('{')?;
    let n = t.find(['}', '{', '\n'])?;
    t[n..].starts_with('}').then(|| (&s[a + 1..a + 1 + n], a + n + 2))
}

/// The argument whose brace opens at token `n`: tokens inside, and the token behind it.
pub fn group(t: &[Token], n: usize) -> Option<(usize, usize)> {
    let (open, close) = match t.get(n)?.kind { Kind::Open => (Kind::Open, Kind::Close), Kind::SquareOpen => (Kind::SquareOpen, Kind::SquareClose), _ => return None };
    let mut deep = 0; let mut curly = 0;
    for (i, k) in t.iter().enumerate().skip(n) {
        if k.kind == open && (open == Kind::Open || curly == 0) { deep += 1 } else if k.kind == close && (open == Kind::Open || curly == 0) { deep -= 1; if deep == 0 { return Some((i, i + 1)) } }
        if open == Kind::SquareOpen { match k.kind { Kind::Open => curly += 1, Kind::Close => { curly -= 1; if curly < 0 { return None } } Kind::Break => return None, _ => {} } }
    }
    None
}
/// Skips blanks and comments.
pub fn next(t: &[Token], mut n: usize) -> usize {
    while t.get(n).is_some_and(|k| k.kind == Kind::Comment || k.kind == Kind::Text && k.text.trim().is_empty()) { n += 1 }
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn comments_and_raw_parts_hide_commands() {
        let s = "a % \\x\n\\verb|\\y{|\\begin{verbatim}\\z{\\end{verbatim}\\section*{A}";
        let c: Vec<_> = lex(s).iter().filter(|t| t.kind == Kind::Command).map(|t| t.text.to_string()).collect();
        assert_eq!(c, ["\\verb", "\\begin", "\\end", "\\section*"]);
        assert_eq!(lex(s).iter().map(|t| t.text).collect::<String>(), s, "nothing is lost");
    }
}
