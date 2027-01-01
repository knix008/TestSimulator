//! Words and letters of the text, without commands and formulas.
use crate::lex::{group, lex, next, Kind};
use serde::Serialize;

#[derive(Default, Debug, Serialize, PartialEq)]
pub struct Count { pub words: usize, pub letters: usize, pub letters_no_space: usize, pub hangul: usize, pub heads: usize, pub inline: usize, pub display: usize, pub figures: usize, pub tables: usize, pub cites: usize, pub lines: usize }

pub fn count(s: &str) -> Count {
    let t = lex(s);
    let mut c = Count { lines: s.lines().count(), ..Count::default() };
    let begin = s.find("\\begin{document}").map_or(0, |i| i + 16);
    let mut text = String::new(); let mut math: Option<&str> = None; let mut env = 0; let mut i = 0;
    while i < t.len() {
        let k = t[i];
        if k.at < begin { i += 1; continue }
        match k.kind {
            Kind::Math => { if math.is_none() { if k.text == "$" { c.inline += 1 } else { c.display += 1 } math = Some(k.text) } else { math = None } }
            Kind::Text if math.is_none() && env == 0 => text.push_str(k.text),
            Kind::Break => text.push(' '),
            Kind::Command => {
                let n = k.text[1..].trim_end_matches('*');
                let a = next(&t, i + 1);
                let word = || group(&t, a).map(|g| s[t[a].end()..t[g.0].at].trim_end_matches('*').to_string()).unwrap_or_default();
                match n {
                    "section" | "chapter" | "subsection" | "subsubsection" | "part" | "paragraph" => c.heads += 1,
                    "begin" => { match word().as_str() { "equation" | "align" | "gather" | "multline" | "displaymath" => { c.display += 1; env += 1 } "tikzpicture" => env += 1, "figure" => c.figures += 1, "table" | "longtable" => c.tables += 1, _ => {} } if let Some(g) = group(&t, a) { i = g.1; continue } }
                    "end" => { if matches!(word().as_str(), "equation" | "align" | "gather" | "multline" | "displaymath" | "tikzpicture") { env = env.max(1) - 1 } if let Some(g) = group(&t, a) { i = g.1; continue } }
                    "(" => { c.inline += 1; math = Some("(") } "[" => { c.display += 1; math = Some("[") } ")" | "]" => math = None,
                    "label" | "ref" | "eqref" | "pageref" | "autoref" | "includegraphics" | "input" | "include" | "usepackage" | "bibliography" | "bibliographystyle" | "vspace" | "hspace" | "setcounter" | "url" | "pagestyle" => { let mut q = a; while let Some(g) = group(&t, q) { q = next(&t, g.1) } i = q.max(i + 1); continue }
                    x if x.contains("cite") => { c.cites += 1; let mut q = a; while let Some(g) = group(&t, q) { q = g.1 } i = q.max(i + 1); continue }
                    _ => text.push(' '),
                }
            }
            _ => {}
        }
        i += 1;
    }
    c.words = text.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)).count();
    let body = text.split_whitespace().collect::<Vec<_>>().join(" ");
    c.letters = body.chars().count(); c.letters_no_space = body.chars().filter(|c| !c.is_whitespace()).count();
    c.hangul = body.chars().filter(|c| ('가'..='힣').contains(c)).count();
    c
}
#[cfg(test)]
mod tests {
    #[test]
    fn only_the_text_counts() {
        let c = super::count("\\documentclass{x}\\begin{document}\\section{하나 둘}\nabc $x+y$ \\cite{k} \\textbf{de}. % no\n\\begin{equation}a b c\\end{equation}\\end{document}");
        assert_eq!((c.words, c.heads, c.inline, c.display, c.cites, c.hangul), (4, 1, 1, 1, 1, 3));
    }
}
