//! Markdown to LaTeX, and LaTeX to plain text or Markdown.
use crate::lex::{group, lex, next, Kind};
use crate::table::safe;
use pulldown_cmark::{Alignment, CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

/// `chapters`: a heading of the first level is a chapter.
pub fn from_markdown(s: &str, chapters: bool) -> String {
    let mut o = String::new(); let mut lists: Vec<bool> = vec![]; let mut code = false; let mut cell = 0; let mut alt: Option<(String, String)> = None;
    let opt = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_FOOTNOTES | Options::ENABLE_MATH | Options::ENABLE_TASKLISTS;
    let level = |l: HeadingLevel| { let n = l as usize - 1 + usize::from(!chapters); ["chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph", "subparagraph"][n.min(6)] };
    for e in Parser::new_ext(s, opt) {
        match e {
            Event::Start(t) => match t {
                Tag::Heading { level: l, .. } => o += &format!("\n\\{}{{", level(l)),
                Tag::Paragraph if lists.is_empty() => o.push('\n'),
                Tag::BlockQuote(_) => o += "\n\\begin{quote}",
                Tag::CodeBlock(k) => { code = true; let lang = match k { CodeBlockKind::Fenced(l) if !l.is_empty() => l.split(',').next().unwrap_or("").to_string(), _ => String::new() }; let known = ["python", "c", "c++", "java", "html", "sql", "bash", "r", "matlab", "perl", "ruby", "xml"].contains(&lang.to_lowercase().as_str()); o += &if known { format!("\n\\begin{{lstlisting}}[language={lang}]\n") } else { "\n\\begin{lstlisting}\n".into() } }
                Tag::List(n) => { if !o.ends_with('\n') { o.push('\n') } o += &format!("{}\\begin{{{}}}\n", "  ".repeat(lists.len()), if n.is_some() { "enumerate" } else { "itemize" }); lists.push(n.is_some()) }
                Tag::Item => o += &format!("{}\\item ", "  ".repeat(lists.len())),
                Tag::Emphasis => o += "\\emph{", Tag::Strong => o += "\\textbf{", Tag::Strikethrough => o += "\\sout{",
                Tag::Link { dest_url, .. } => o += &format!("\\href{{{}}}{{", dest_url.replace('%', "\\%").replace('#', "\\#")),
                Tag::Image { dest_url, .. } => alt = Some((dest_url.to_string(), String::new())),
                Tag::Table(a) => { let c: String = a.iter().map(|a| match a { Alignment::Center => 'c', Alignment::Right => 'r', _ => 'l' }).collect(); o += &format!("\n\\begin{{center}}\n  \\begin{{tabular}}{{{c}}}\n    \\hline\n") }
                Tag::TableHead | Tag::TableRow => { cell = 0; o += "    " }
                Tag::TableCell => { if cell > 0 { o += " & " } cell += 1 }
                Tag::FootnoteDefinition(n) => o += &format!("\n\\footnotetext[{}]{{", n.parse::<u32>().unwrap_or(1)),
                _ => {}
            },
            Event::End(t) => match t {
                TagEnd::Heading(_) => o += "}\n", TagEnd::Paragraph => o.push('\n'),
                TagEnd::BlockQuote(_) => o += "\\end{quote}\n",
                TagEnd::CodeBlock => { code = false; o += "\\end{lstlisting}\n" }
                TagEnd::List(n) => { lists.pop(); if !o.ends_with('\n') { o.push('\n') } o += &format!("{}\\end{{{}}}\n", "  ".repeat(lists.len()), if n { "enumerate" } else { "itemize" }) }
                TagEnd::Item => if !o.ends_with('\n') { o.push('\n') },
                TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough | TagEnd::Link => o.push('}'),
                TagEnd::Image => if let Some((url, words)) = alt.take() { o += &format!("\\begin{{figure}}[htbp]\n  \\centering\n  \\includegraphics[width=.8\\linewidth]{{{url}}}\n  \\caption{{{}}}\n\\end{{figure}}", safe(&words)) },
                TagEnd::Table => o += "    \\hline\n  \\end{tabular}\n\\end{center}\n",
                TagEnd::TableHead => o += " \\\\\n    \\hline\n", TagEnd::TableRow => o += " \\\\\n",
                TagEnd::FootnoteDefinition => o += "}\n",
                _ => {}
            },
            Event::Text(t) => if let Some(a) = &mut alt { a.1 += &t } else if code { o += &t } else { o += &safe(&t) },
            Event::Code(t) => o += &format!("\\texttt{{{}}}", safe(&t)),
            Event::InlineMath(t) => o += &format!("${t}$"),
            Event::DisplayMath(t) => o += &format!("\n\\[\n  {}\n\\]\n", t.trim()),
            Event::SoftBreak => o.push('\n'), Event::HardBreak => o += "\\\\\n",
            Event::Rule => o += "\n\\bigskip\\hrule\\bigskip\n",
            Event::FootnoteReference(n) => o += &format!("\\footnotemark[{}]", n.parse::<u32>().unwrap_or(1)),
            Event::TaskListMarker(on) => o += if on { "[$\\boxtimes$] " } else { "[$\\square$] " },
            _ => {}
        }
    }
    // One empty line between parts is enough.
    while o.contains("\n\n\n") { o = o.replace("\n\n\n", "\n\n") }
    o.trim().to_string() + "\n"
}
/// A whole document around the converted text.
pub fn document(body: &str, title: &str, korean: bool) -> String {
    let mut p = String::from("\\documentclass[11pt,a4paper]{article}\n");
    if korean { p += "\\usepackage{kotex}\n" }
    p += "\\usepackage{amsmath,amssymb}\n\\usepackage{graphicx}\n";
    if body.contains("lstlisting") { p += "\\usepackage{listings}\n\\lstset{basicstyle=\\ttfamily\\small,breaklines=true,columns=fullflexible}\n" }
    if body.contains("\\sout{") { p += "\\usepackage[normalem]{ulem}\n" }
    // The usual text fonts lack Greek and the signs of mathematics.
    let signs: Vec<(char, &str)> = [('α', "\\alpha"), ('β', "\\beta"), ('γ', "\\gamma"), ('δ', "\\delta"), ('θ', "\\theta"), ('λ', "\\lambda"), ('μ', "\\mu"), ('π', "\\pi"), ('σ', "\\sigma"), ('φ', "\\varphi"), ('ω', "\\omega"), ('Δ', "\\Delta"), ('Σ', "\\Sigma"), ('Ω', "\\Omega"), ('≤', "\\le"), ('≥', "\\ge"), ('≠', "\\ne"), ('≈', "\\approx"), ('≡', "\\equiv"), ('∞', "\\infty"), ('∑', "\\sum"), ('∏', "\\prod"), ('∫', "\\int"), ('√', "\\surd"), ('∂', "\\partial"), ('∈', "\\in"), ('→', "\\to"), ('←', "\\leftarrow"), ('↑', "\\uparrow"), ('↓', "\\downarrow"), ('↔', "\\leftrightarrow"), ('⇒', "\\Rightarrow"), ('−', "-")].into_iter().filter(|s| body.contains(s.0)).collect();
    if !signs.is_empty() { p += "\\usepackage{newunicodechar}\n"; for (c, tex) in signs { p += &format!("\\newunicodechar{{{c}}}{{\\ensuremath{{{tex}}}}}\n") } }
    p += "\\usepackage{hyperref}\n";
    if !title.is_empty() { p += &format!("\n\\title{{{}}}\n\\author{{}}\n\\date{{\\today}}\n", safe(title)) }
    format!("{p}\n\\begin{{document}}\n{}{body}\\end{{document}}\n", if title.is_empty() { "" } else { "\\maketitle\n\n" })
}

/// Text without commands; `md` keeps headings, lists, bold and formulas as Markdown writes them.
pub fn to_text(s: &str, md: bool) -> String {
    let from = s.find("\\begin{document}").map_or(0, |i| i + 16);
    let to = s.find("\\end{document}").unwrap_or(s.len());
    let mut o = String::new();
    walk(&s[from..to.max(from)], md, &mut o, &mut vec![]);
    let mut out = String::new(); let mut empty = 1;
    for l in o.lines() { let l = l.trim_end(); if l.trim().is_empty() { empty += 1; if empty == 1 { out.push('\n') } } else { empty = 0; out += if md { l } else { l.trim_start() }; out.push('\n') } }
    out.trim().to_string() + "\n"
}
fn walk(s: &str, md: bool, o: &mut String, lists: &mut Vec<(bool, usize)>) {
    let base = usize::from(!s.contains("\\chapter")); let t = lex(s); let mut i = 0; let mut math = false;
    let part = |a: usize| -> Option<(&str, usize)> { let mut n = next(&t, a); while t.get(n).is_some_and(|k| k.kind == Kind::SquareOpen) { n = next(&t, group(&t, n)?.1) } let g = group(&t, n)?; Some((&s[t[n].end()..t[g.0].at], g.1)) };
    while i < t.len() {
        let k = t[i];
        i += 1;
        match k.kind {
            Kind::Math => { math = !math; if md { o.push_str(k.text) } }
            _ if math => o.push_str(k.text),
            Kind::Text => o.push_str(&k.text.replace('~', " ").replace("---", "—").replace("--", "–").replace("``", "“").replace("''", "”").replace('&', "\t")),
            Kind::Break => o.push_str("\n\n"),
            Kind::Raw => o.push_str(k.text.trim_matches(|c| c == '|' || c == '!')),
            Kind::Command => {
                let n = k.text[1..].trim_end_matches('*');
                let deep = |n: &str| ["part", "chapter", "section", "subsection", "subsubsection", "paragraph"].iter().position(|h| *h == n);
                if let Some(d) = deep(n) { if let Some((x, z)) = part(i) { o.push_str("\n\n"); if md { o.push_str(&"#".repeat(d.max(1) - base)); o.push(' ') } walk(x, md, o, lists); o.push_str("\n\n"); i = z } continue }
                match n {
                    "\\" | "newline" => o.push('\n'),
                    "&" | "%" | "$" | "#" | "_" | "{" | "}" => o.push_str(n),
                    " " | "," | ";" | "quad" | "qquad" => o.push(' '),
                    "LaTeX" | "TeX" => o.push_str(n), "today" => {}, "ldots" | "dots" => o.push('…'), "textbackslash" => o.push('\\'),
                    "[" | "(" => { let stop = if n == "[" { "\\]" } else { "\\)" }; let z = t[i..].iter().position(|x| x.text == stop).map_or(t.len(), |p| i + p); let x = &s[k.end()..t.get(z).map_or(s.len(), |x| x.at)]; o.push_str(&if md && n == "[" { format!("\n\n$$\n{}\n$$\n\n", x.trim()) } else if md { format!("${x}$") } else { x.to_string() }); i = z + 1 }
                    "textbf" | "emph" | "textit" | "texttt" => if let Some((x, z)) = part(i) { let m = if !md { "" } else { match n { "textbf" => "**", "texttt" => "`", _ => "*" } }; o.push_str(m); walk(x, md, o, lists); o.push_str(m); i = z },
                    "href" => if let Some((u, z)) = part(i) { if let Some((x, y)) = part(z) { if md { o.push('['); walk(x, md, o, lists); o.push_str(&format!("]({u})")) } else { walk(x, md, o, lists) } i = y } },
                    "url" => if let Some((x, z)) = part(i) { o.push_str(x); i = z },
                    "ref" | "eqref" | "pageref" | "autoref" | "cref" | "cite" | "citep" | "citet" => if let Some((x, z)) = part(i) { o.push_str(&format!("[{x}]")); i = z },
                    "includegraphics" => if let Some((x, z)) = part(i) { if md { o.push_str(&format!("![]({x})")) } i = z },
                    "footnote" => if let Some((x, z)) = part(i) { o.push_str(" ("); walk(x, md, o, lists); o.push(')'); i = z },
                    "caption" | "title" | "author" => if let Some((x, z)) = part(i) { o.push('\n'); walk(x, md, o, lists); o.push('\n'); i = z },
                    "item" => { let d = lists.len().max(1) - 1; if !o.ends_with("\n\n") { while o.ends_with([' ', '\n']) { o.pop(); } o.push('\n') } o.push_str(&"  ".repeat(d)); match lists.last_mut() { Some((true, c)) => { *c += 1; o.push_str(&format!("{c}. ")) } _ => o.push_str(if md { "- " } else { "• " }) } while t.get(i).is_some_and(|k| k.kind == Kind::Text && k.text.trim().is_empty()) { i += 1 } if let Some(x) = t.get(i).filter(|k| k.kind == Kind::Text) { o.push_str(&x.text.trim_start().replace('~', " ")); i += 1 } }
                    "begin" => if let Some((x, z)) = part(i) {
                        i = z;
                        match x.trim_end_matches('*') {
                            "itemize" | "description" | "enumerate" => { if lists.is_empty() { o.push_str("\n\n") } lists.push((x.starts_with("enum"), 0)) }
                            "equation" | "align" | "gather" | "multline" => { let stop = format!("\\end{{{x}}}"); let a = t[z - 1].end(); let e = s[a..].find(&stop).map_or(s.len(), |p| a + p); let f = s[a..e].trim(); let f = if x.starts_with("align") { format!("\\begin{{aligned}}\n{f}\n\\end{{aligned}}") } else { f.into() }; o.push_str(&if md { format!("\n\n$$\n{f}\n$$\n\n") } else { format!("\n{}\n", s[a..e].trim()) }); i = t.iter().position(|k| k.at >= e).unwrap_or(t.len()) }
                            "tabular" | "tabularx" | "longtable" => { let a = k.at; let e = s[a..].find("\\end{tab").or_else(|| s[a..].find("\\end{longtab")).map_or(s.len(), |p| a + p); let e = s[e..].find('}').map_or(s.len(), |p| e + p + 1); let v = crate::table::read(&s[a..e]); if let Some(r) = v["rows"].as_array() { o.push_str("\n\n"); for (n, r) in r.iter().enumerate() { let c: Vec<String> = r.as_array().unwrap().iter().map(|c| { let mut x = String::new(); walk(c.as_str().unwrap_or(""), md, &mut x, &mut vec![]); x }).collect(); if md { o.push_str(&format!("| {} |\n", c.join(" | "))); if n == 0 { o.push_str(&format!("|{}\n", " --- |".repeat(c.len()))) } } else { o.push_str(&c.join("\t")); o.push('\n') } } o.push('\n') } i = t.iter().position(|k| k.at >= e).unwrap_or(t.len()) }
                            "lstlisting" | "verbatim" | "minted" => { let raw = t[i..].iter().position(|k| k.kind == Kind::Raw).map(|p| i + p); if let Some(r) = raw { let x = t[r].text; let x = if x.starts_with('[') { x.split_once('\n').map_or("", |v| v.1) } else { x }; o.push_str(&if md { format!("\n\n```\n{}\n```\n\n", x.trim_matches('\n')) } else { format!("\n{x}\n") }); i = r + 1 } }
                            "tikzpicture" => { let e = s[k.at..].find("\\end{tikzpicture}").map_or(s.len(), |p| k.at + p); i = t.iter().position(|k| k.at >= e).unwrap_or(t.len()) }
                            _ => { o.push_str("\n\n"); while t.get(i).is_some_and(|k| k.kind == Kind::SquareOpen) { i = group(&t, i).map_or(i + 1, |g| g.1) } }
                        }
                    },
                    "end" => if let Some((x, z)) = part(i) { if matches!(x, "itemize" | "enumerate" | "description") { lists.pop(); } o.push_str("\n\n"); i = z },
                    "label" | "vspace" | "hspace" | "index" | "bibliographystyle" | "bibliography" | "input" | "include" | "setcounter" | "pagestyle" | "thispagestyle" | "usepackage" | "documentclass" => if let Some((_, z)) = part(i) { i = z },
                    _ => {}
                }
            }
            _ => {}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn markdown_and_back() {
        let md = "# 제목\n\n본문 **굵게** `a_b` $x^2$ 50%\n\n- 하나\n- 둘\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n```python\nx = 1\n```\n";
        let t = from_markdown(md, false);
        assert!(t.contains("\\section{제목}") && t.contains("\\textbf{굵게}") && t.contains("a\\_b") && t.contains("$x^2$") && t.contains("50\\%") && t.contains("{lr}") && t.contains("language=python"), "{t}");
        assert!(crate::read::read(&t).wrong.is_empty());
        let b = to_text(&document(&t, "", true), true);
        for w in ["# 제목", "**굵게**", "`a_b`", "$x^2$", "- 하나", "| 1 | 2 |", "```\nx = 1"] { assert!(b.contains(w), "{w} in {b}") }
        let p = to_text(&t, false); assert!(!p.contains("\\"), "{p}");
    }
}
