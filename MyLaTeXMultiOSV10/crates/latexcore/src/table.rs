//! Tables: from cells to LaTeX, and from CSV, tabs or an existing tabular to cells.
use crate::lex::{group, lex, next, Kind};
use crate::util::Args;
use serde_json::{json, Value};

/// Letters that mean something to TeX, written so that they stand for themselves.
pub fn safe(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() { match c { '&' | '%' | '$' | '#' | '_' | '{' | '}' => { o.push('\\'); o.push(c) } '~' => o.push_str("\\textasciitilde{}"), '^' => o.push_str("\\textasciicircum{}"), '\\' => o.push_str("\\textbackslash{}"), '<' => o.push_str("\\textless{}"), '>' => o.push_str("\\textgreater{}"), _ => o.push(c) } }
    o
}
/// { rows: [[text]], align: "lcr", head: rows of headings, lines: "book"|"grid"|"none"|"rows", caption, label, float, safe, bold }
pub fn write(v: &Value) -> String {
    let rows: Vec<Vec<String>> = v["rows"].as_array().map(|r| r.iter().map(|r| r.as_array().map(|c| c.iter().map(|c| { let t = c.as_str().unwrap_or("").replace('\n', " "); if v.b("safe") { safe(&t) } else { t } }).collect()).unwrap_or_default()).collect()).unwrap_or_default();
    let n = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
    let given: Vec<char> = v.s("align").chars().filter(|c| "lcrX".contains(*c)).collect();
    let align: Vec<String> = (0..n).map(|i| given.get(i).copied().unwrap_or('l').to_string()).collect();
    let lines = v.s("lines"); let head = v.i("head").unwrap_or(1) as usize;
    let (top, mid, end) = match lines { "book" => ("\\toprule", "\\midrule", "\\bottomrule"), "none" => ("", "", ""), _ => ("\\hline", "\\hline", "\\hline") };
    let spec = if lines == "grid" { format!("|{}|", align.join("|")) } else { align.concat() };
    let wide: Vec<usize> = (0..n).map(|k| rows.iter().filter_map(|r| r.get(k)).map(|c| c.chars().count()).max().unwrap_or(0)).collect();
    let float = v["float"].as_bool().unwrap_or(true); let pad = if float { "  " } else { "" };
    let mut o = String::new();
    if float { o += "\\begin{table}[htbp]\n  \\centering\n"; if !v.s("caption").is_empty() { o += &format!("  \\caption{{{}}}\n", v.s("caption")) } if !v.s("label").is_empty() { o += &format!("  \\label{{{}}}\n", v.s("label")) } }
    let x = spec.contains('X');
    o += &if x { format!("{pad}\\begin{{tabularx}}{{\\linewidth}}{{{spec}}}\n") } else { format!("{pad}\\begin{{tabular}}{{{spec}}}\n") };
    let line = |o: &mut String, l: &str| if !l.is_empty() { *o += &format!("{pad}  {l}\n") };
    line(&mut o, top);
    for (i, r) in rows.iter().enumerate() {
        let c: Vec<String> = (0..n).map(|k| { let t = r.get(k).map(String::as_str).unwrap_or(""); let t = if v.b("bold") && i < head && !t.is_empty() { format!("\\textbf{{{t}}}") } else { t.into() }; let w = wide[k] + if v.b("bold") { 9 } else { 0 }; format!("{t}{}", " ".repeat(w.saturating_sub(t.chars().count()))) }).collect();
        o += &format!("{pad}  {} \\\\\n", c.join(" & ").trim_end());
        if i + 1 == rows.len() { line(&mut o, end) } else if i + 1 == head { line(&mut o, mid) } else if lines == "grid" || lines == "rows" { line(&mut o, "\\hline") }
    }
    o += &format!("{pad}\\end{{tabular{}}}\n", if x { "x" } else { "" });
    if float { o += "\\end{table}\n" }
    o
}
/// Text with tabs, commas or semicolons as cells.
pub fn cells(s: &str) -> Vec<Vec<String>> {
    let first = s.lines().next().unwrap_or("");
    let d = ['\t', ';', ','].into_iter().max_by_key(|d| first.matches(*d).count()).unwrap_or(',');
    let (mut rows, mut row, mut c, mut quoted) = (vec![], vec![], String::new(), false);
    let mut it = s.chars().peekable();
    while let Some(x) = it.next() { match x { '"' if quoted && it.peek() == Some(&'"') => { c.push('"'); it.next(); } '"' if quoted || c.is_empty() => quoted = !quoted, '\r' => {} '\n' if !quoted => { row.push(std::mem::take(&mut c)); rows.push(std::mem::take(&mut row)) } _ if x == d && !quoted => row.push(std::mem::take(&mut c)), _ => c.push(x) } }
    if !c.is_empty() || !row.is_empty() { row.push(c); rows.push(row) }
    rows
}
/// The first table of a source → what `write` takes, or null.
pub fn read(s: &str) -> Value {
    let t = lex(s);
    let Some((n, x)) = t.iter().enumerate().find_map(|(i, k)| (k.text == "\\begin").then(|| s[k.end()..].starts_with("{tabularx}").then_some(true).or(s[k.end()..].starts_with("{tabular}").then_some(false))).flatten().map(|x| (i, x))) else { return Value::Null };
    let mut i = match group(&t, n + 1) { Some(g) => next(&t, g.1), None => return Value::Null };
    if x { i = group(&t, i).map_or(i, |g| next(&t, g.1)) }
    while t.get(i).is_some_and(|k| k.kind == Kind::SquareOpen) { i = group(&t, i).map_or(i + 1, |g| next(&t, g.1)) }
    let Some(g) = group(&t, i) else { return Value::Null };
    let spec = &s[t[i].end()..t[g.0].at];
    let mut deep = 0; let mut rows: Vec<Vec<String>> = vec![]; let mut row = vec![]; let mut c = String::new(); let mut lines: Vec<(usize, &str)> = vec![];
    for k in &t[g.1..] {
        match k.kind {
            Kind::Command if k.text == "\\end" && deep == 0 => break,
            Kind::Command if deep == 0 && k.text == "\\\\" => { row.push(std::mem::take(&mut c).trim().to_string()); rows.push(std::mem::take(&mut row)) }
            Kind::Command if deep == 0 && matches!(k.text, "\\hline" | "\\toprule" | "\\midrule" | "\\bottomrule") => lines.push((rows.len(), k.text)),
            Kind::Text if deep == 0 => for (n, p) in k.text.split('&').enumerate() { if n > 0 { row.push(std::mem::take(&mut c).trim().to_string()) } c.push_str(p) },
            Kind::Comment => {}
            _ => { match k.kind { Kind::Open => deep += 1, Kind::Close => deep -= 1, _ => {} } c.push_str(k.text) }
        }
    }
    if !c.trim().is_empty() || !row.is_empty() { row.push(c.trim().into()); rows.push(row) }
    let info = crate::read::read(s);
    let kind = if lines.iter().any(|l| l.1 == "\\toprule") { "book" } else if spec.contains('|') { "grid" } else if lines.is_empty() { "none" } else { "rows" };
    let head = lines.iter().find(|l| l.0 > 0 && l.0 < rows.len()).map_or(0, |l| l.0);
    json!({ "rows": rows, "align": spec.chars().filter(|c| "lcrX".contains(*c)).collect::<String>(), "lines": kind, "head": head, "float": s.contains("\\begin{table"), "caption": info.floats.iter().find(|f| f.kind.starts_with("table")).map(|f| f.more.clone()).unwrap_or_default(), "label": info.labels.first().map(|l| l.name.clone()).unwrap_or_default() })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_table_goes_there_and_back() {
        let v = json!({ "rows": [["이름", "값"], ["a_1", "50%"]], "align": "lr", "head": 1, "lines": "book", "caption": "표", "label": "tab:a", "safe": true });
        let s = write(&v);
        assert!(s.contains("a\\_1") && s.contains("50\\%") && s.contains("\\midrule"), "{s}");
        let r = read(&s);
        assert_eq!((r["rows"][1][1].as_str(), r["align"].as_str(), r["lines"].as_str(), r["head"].as_i64(), r["label"].as_str(), r["caption"].as_str()), (Some("50\\%"), Some("lr"), Some("book"), Some(1), Some("tab:a"), Some("표")));
        assert_eq!(cells("a,\"b,\"\"c\"\n1,2\n"), [["a", "b,\"c"], ["1", "2"]]);
        assert!(read("no table").is_null());
    }
}
