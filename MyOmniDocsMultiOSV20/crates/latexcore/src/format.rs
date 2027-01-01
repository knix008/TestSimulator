//! Lays a source out tidily: indents environments, lines up the columns of tables, takes away trailing blanks.
//! What TeX makes of it does not change: only blanks at the ends of lines and around `&` do.
use crate::lex::{brace, RAW};

pub struct Look { pub indent: String, pub align: bool, pub blank: usize }
impl Default for Look { fn default() -> Self { Look { indent: "  ".into(), align: true, blank: 1 } } }

/// The line without its comment.
fn code(l: &str) -> &str { let b = l.as_bytes(); let mut i = 0; while i < b.len() { match b[i] { b'\\' => i += 1, b'%' => return &l[..i], _ => {} } i += 1 } l }
fn count(l: &str, what: &str) -> i32 { code(l).matches(what).count() as i32 }
const FLAT: [&str; 1] = ["document"];
const COLUMNS: [&str; 18] = ["tabular", "tabular*", "tabularx", "longtable", "array", "align", "align*", "aligned", "matrix", "pmatrix", "bmatrix", "vmatrix", "cases", "alignat", "split", "tabulary", "Bmatrix", "smallmatrix"];

pub fn tidy(s: &str, look: &Look) -> String {
    let mut out: Vec<String> = vec![]; let mut deep = 0i32; let mut raw: Option<String> = None; let mut empty = 0;
    let mut table: Vec<usize> = vec![];
    for l in s.lines() {
        if let Some(e) = &raw {
            if l.trim_start().starts_with(&format!("\\end{{{e}}}")) { raw = None; deep = (deep - 1).max(0); out.push(look.indent.repeat(deep as usize) + l.trim()) } else { out.push(l.into()) }
            continue;
        }
        let t = l.trim();
        if t.is_empty() { empty += 1; if empty <= look.blank { out.push(String::new()) } continue }
        empty = 0;
        let c = code(t);
        let first_end = c.starts_with("\\end{"); let flat = |k: &str| FLAT.iter().map(|f| count(c, &format!("\\{k}{{{f}}}"))).sum::<i32>();
        let (begins, ends) = (count(t, "\\begin{") - flat("begin"), count(t, "\\end{") - flat("end"));
        let braces = { let mut n = 0i32; let mut low = 0i32; let b = c.as_bytes(); let mut i = 0; while i < b.len() { match b[i] { b'\\' => i += 1, b'{' => n += 1, b'}' => { n -= 1; low = low.min(n) } _ => {} } i += 1 } (n, low) };
        let back = if first_end && ends > 0 { 1 } else if c.starts_with(['}', ']']) && braces.1 < 0 { 1 } else if c.starts_with("\\]") { 1 } else { 0 };
        let mut own = (deep - back).max(0);
        if c.starts_with("\\item") && deep > 0 && table.is_empty() { own = own.max(0) }
        out.push(look.indent.repeat(own as usize) + t);
        deep = (deep + begins - ends + braces.0.signum() * braces.0.abs().min(1) + count(t, "\\[") - count(t, "\\\\[") - count(t, "\\]")).max(0);
        if let Some(i) = c.rfind("\\begin{") { if let Some((e, _)) = brace(c, i + 6) { if RAW.contains(&e) && !c[i..].contains("\\end{") { raw = Some(e.into()) } else if COLUMNS.contains(&e) { table.push(out.len()) } } }
        if look.align { if let Some(e) = c.find("\\end{").and_then(|i| brace(c, i + 4)) { if COLUMNS.contains(&e.0) { if let Some(a) = table.pop() { let z = out.len() - 1; if a < z { line_up(&mut out[a..z]) } } } } }
    }
    while out.last().is_some_and(String::is_empty) { out.pop(); }
    out.join("\n") + "\n"
}
/// Columns of `&` under one another.
fn line_up(l: &mut [String]) {
    let cut = |s: &str| -> Vec<String> { let c: Vec<char> = s.chars().collect(); let (mut v, mut now, mut i, mut deep) = (vec![], String::new(), 0, 0); while i < c.len() { match c[i] { '\\' if i + 1 < c.len() => { now.push('\\'); i += 1; now.push(c[i]) } '{' => { deep += 1; now.push('{') } '}' => { deep -= 1; now.push('}') } '&' if deep == 0 => v.push(std::mem::take(&mut now)), x => now.push(x) } i += 1 } v.push(now); v };
    let wide = |s: &str| s.chars().map(|c| if ('\u{1100}'..='\u{ffdc}').contains(&c) { 2 } else { 1 }).sum::<usize>();
    let rows: Vec<Option<Vec<String>>> = l.iter().map(|s| (code(s).len() == s.len() && code(s).contains('&') && !s.contains("\\multicolumn")).then(|| cut(s))).collect();
    let n = rows.iter().flatten().map(Vec::len).max().unwrap_or(0);
    if n < 2 || rows.iter().flatten().count() < 2 { return }
    let w: Vec<usize> = (0..n).map(|k| rows.iter().flatten().filter(|r| k + 1 < r.len()).filter_map(|r| r.get(k)).map(|c| wide(if k == 0 { c.trim_end() } else { c.trim() })).max().unwrap_or(0)).collect();
    for (s, r) in l.iter_mut().zip(&rows) { if let Some(r) = r {
        let v: Vec<String> = r.iter().enumerate().map(|(k, c)| { let c = if k == 0 { c.trim_end() } else { c.trim() }; if k + 1 < r.len() { format!("{c}{}", " ".repeat(w[k] - wide(c))) } else { c.into() } }).collect();
        *s = v.join(" & ").trim_end().to_string();
    } }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sources_are_laid_out() {
        let s = "\\begin{document}\n\\begin{itemize}\n\\item a   \n\\begin{tabular}{ll}\na & 한글 \\\\\nbbb & c \\\\\n\\end{tabular}\n\\end{itemize}\n\n\n\n\\begin{verbatim}\n   keep & this\n\\end{verbatim}\n\\end{document}";
        let w = "\\begin{document}\n\\begin{itemize}\n  \\item a\n  \\begin{tabular}{ll}\n    a   & 한글 \\\\\n    bbb & c \\\\\n  \\end{tabular}\n\\end{itemize}\n\n\\begin{verbatim}\n   keep & this\n\\end{verbatim}\n\\end{document}\n";
        assert_eq!(tidy(s, &Look::default()), w);
        assert_eq!(tidy(w, &Look::default()), w, "a second time changes nothing");
    }
}
