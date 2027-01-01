//! What stands in one source file: headings, labels, references, environments, macros, packages, and what is wrong
//! with its braces.
use crate::lex::{group, lex, next, Kind, Token};
use crate::util::Places;
use serde::Serialize;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Item {
    pub name: String,
    /// UTF-16 places of the whole and its line, from 1.
    pub from: usize,
    pub to: usize,
    pub line: usize,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub more: String,
    #[serde(skip_serializing_if = "is_zero")]
    pub level: i32,
}
fn is_zero(n: &i32) -> bool { *n == 0 }

#[derive(Clone, Debug, Default, Serialize)]
pub struct Info {
    pub heads: Vec<Item>,
    pub labels: Vec<Item>,
    pub refs: Vec<Item>,
    pub cites: Vec<Item>,
    /// \input and \include: `name` as written.
    pub inputs: Vec<Item>,
    pub pictures: Vec<Item>,
    pub bibs: Vec<Item>,
    /// `\bibitem`s of the file itself.
    pub entries: Vec<Item>,
    pub packages: Vec<Item>,
    pub macros: Vec<Item>,
    /// Figures, tables, theorems …; `more` is the caption.
    pub floats: Vec<Item>,
    pub todos: Vec<Item>,
    /// Every environment from \begin to the end of \end.
    pub envs: Vec<Item>,
    pub wrong: Vec<Item>,
    pub class: String,
    pub class_options: String,
    pub is_root: bool,
    /// `% !TEX root = …`, `% !TEX program = …`
    pub root: String,
    pub program: String,
    pub index: bool,
}

const HEADS: [(&str, i32); 8] = [("part", 1), ("chapter", 2), ("section", 3), ("subsection", 4), ("subsubsection", 5), ("paragraph", 6), ("subparagraph", 7), ("frametitle", 4)];
const REFS: [&str; 13] = ["ref", "pageref", "eqref", "autoref", "cref", "Cref", "nameref", "vref", "hyperref", "subref", "cpageref", "labelcref", "Vref"];
const CITES: [&str; 16] = ["cite", "citep", "citet", "citealp", "citealt", "citeauthor", "citeyear", "citeyearpar", "parencite", "textcite", "autocite", "footcite", "fullcite", "supercite", "nocite", "Citet"];
const FLOATS: [&str; 26] = ["figure", "figure*", "table", "table*", "wrapfigure", "algorithm", "lstlisting", "theorem", "lemma", "definition", "corollary", "proposition", "proof", "example", "remark", "equation", "align", "gather", "multline", "frame", "tikzpicture", "tabular", "longtable", "equation*", "align*", "minted"];

/// The words of a piece of source without its commands.
pub fn plain(t: &[Token]) -> String {
    let mut out = String::new();
    let mut i = 0;
    while i < t.len() {
        let k = &t[i];
        match k.kind {
            Kind::Text => out.push_str(k.text),
            Kind::Break => out.push(' '),
            Kind::Math => out.push('$'),
            Kind::SquareOpen | Kind::SquareClose => out.push_str(k.text),
            Kind::Command => match k.text {
                "\\\\" | "\\newline" | "\\quad" | "\\qquad" | "\\," | "\\ " | "\\;" => out.push(' '),
                "\\&" | "\\%" | "\\$" | "\\#" | "\\_" | "\\{" | "\\}" => out.push_str(&k.text[1..]),
                "\\LaTeX" | "\\TeX" => out.push_str(&k.text[1..]),
                "\\label" | "\\footnote" | "\\index" | "\\cite" | "\\texorpdfstring" => { let n = next(t, i + 1); if let Some((_, z)) = group(t, n) { i = z; continue } }
                x if in_math(t, i) => out.push_str(x),
                _ => {}
            },
            _ => {}
        }
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn in_math(t: &[Token], i: usize) -> bool { t[..i].iter().filter(|k| k.kind == Kind::Math).count() % 2 == 1 }

struct Reader<'a> { s: &'a str, t: Vec<Token<'a>>, p: Places<'a>, out: Info }
impl<'a> Reader<'a> {
    fn item(&mut self, name: &str, from: usize, to: usize) -> Item {
        let (a, line) = self.p.at(from);
        let (z, _) = self.p.at(to);
        Item { name: name.trim().into(), from: a, to: z, line, ..Item::default() }
    }
    /// The argument in braces after token `n`, after any options: text, options, tokens inside, token behind.
    fn arg(&self, n: usize) -> Option<(&'a str, &'a str, (usize, usize), usize)> {
        let mut i = next(&self.t, n);
        let mut opt = "";
        while self.t.get(i)?.kind == Kind::SquareOpen { let (e, z) = group(&self.t, i)?; if opt.is_empty() { opt = &self.s[self.t[i].end()..self.t[e].at] } i = next(&self.t, z) }
        if self.t.get(i)?.kind != Kind::Open { return None }
        let (e, z) = group(&self.t, i)?;
        Some((&self.s[self.t[i].end()..self.t[e].at], opt, (i + 1, e), z))
    }
    fn list(&mut self, n: usize, kind: &str) -> Vec<Item> {
        let Some((all, opt, _, z)) = self.arg(n) else { return vec![] };
        let base = all.as_ptr() as usize - self.s.as_ptr() as usize;
        let _ = z;
        let mut at = base; let mut out = vec![];
        for part in all.split(',') {
            let name = part.trim();
            if !name.is_empty() { let a = at + (part.len() - part.trim_start().len()); let mut i = self.item(name, a, a + name.len()); i.kind = kind.into(); i.more = opt.into(); out.push(i) }
            at += part.len() + 1;
        }
        out
    }
}

pub fn read(s: &str) -> Info {
    let t = lex(s);
    let mut r = Reader { s, t, p: Places::new(s), out: Info::default() };
    let mut open: Vec<(usize, String, usize, usize)> = vec![]; // byte, name, float number + 1, braces open at its start
    let mut braces: Vec<usize> = vec![];
    let mut maths: Option<(usize, &str)> = None;
    let mut document = true;
    for n in 0..r.t.len() {
        let k = r.t[n];
        match k.kind {
            Kind::Open => braces.push(k.at),
            Kind::Close => if braces.pop().is_none() && document { let mut i = r.item("}", k.at, k.end()); i.kind = "close".into(); r.out.wrong.push(i) },
            Kind::Math => match maths { Some((_, m)) if m == k.text => maths = None, Some(_) if k.text == "$$" => maths = None, None => maths = Some((k.at, k.text)), _ => {} },
            Kind::Break => if let Some((a, "$")) = maths { let mut i = r.item("$", a, a + 1); i.kind = "math".into(); r.out.wrong.push(i); maths = None },
            Kind::Comment => {
                let c = k.text.trim_start_matches('%').trim();
                let low = c.to_lowercase();
                if let Some(x) = low.strip_prefix("!tex").map(str::trim) {
                    let value = c.split_once('=').map_or("", |v| v.1.trim()).to_string();
                    if x.starts_with("root") { r.out.root = value } else if x.contains("program") { r.out.program = value }
                } else if ["todo", "fixme", "할 일", "할일"].iter().any(|w| low.starts_with(w)) { let mut i = r.item(c, k.at, k.end()); i.kind = "comment".into(); r.out.todos.push(i) }
            }
            Kind::Command => {
                let name = &k.text[1..];
                let star = name.trim_end_matches('*');
                if let Some((_, level)) = HEADS.iter().find(|h| h.0 == star) {
                    if let Some((_, _, (a, z), end)) = r.arg(n + 1) {
                        let words = plain(&r.t[a..z]);
                        let to = r.t[end - 1].end();
                        let mut i = r.item(&words, k.at, to); i.level = *level; i.kind = name.into();
                        r.out.heads.push(i);
                    }
                    continue;
                }
                if REFS.contains(&star) { let mut l = if star == "hyperref" { r.arg(n + 1).filter(|a| !a.1.is_empty()).map(|a| { let at = a.1.as_ptr() as usize - s.as_ptr() as usize; vec![r.item(a.1, at, at + a.1.len())] }).unwrap_or_default() } else { r.list(n + 1, star) }; r.out.refs.append(&mut l); continue }
                if CITES.contains(&star) { let mut l = r.list(n + 1, star); l.retain(|i| i.name != "*"); r.out.cites.append(&mut l); continue }
                match star {
                    "label" => { let mut l = r.list(n + 1, ""); if let Some((_, env, f, _)) = open.iter().rev().find(|o| o.1 != "document") { for i in &mut l { i.kind = env.clone(); if *f > 0 { i.more = r.out.floats[*f - 1].more.clone() } else { i.more.clear() } } } else if let (Some(h), Some(i)) = (r.out.heads.last(), l.first_mut()) { i.kind = h.kind.clone(); i.more = h.name.clone() } r.out.labels.append(&mut l) }
                    "input" | "include" | "subfile" => { let mut l = r.list(n + 1, star); r.out.inputs.append(&mut l) }
                    "includegraphics" => { let mut l = r.list(n + 1, ""); r.out.pictures.append(&mut l) }
                    "bibliography" | "addbibresource" => { let mut l = r.list(n + 1, star); r.out.bibs.append(&mut l) }
                    "usepackage" | "RequirePackage" => { let mut l = r.list(n + 1, ""); r.out.packages.append(&mut l) }
                    "documentclass" => if let Some((c, o, ..)) = r.arg(n + 1) { r.out.class = c.trim().into(); r.out.class_options = o.into(); r.out.is_root = true },
                    "makeindex" => r.out.index = true,
                    "bibitem" => { let mut l = r.list(n + 1, "bibitem"); r.out.entries.append(&mut l) }
                    "todo" => if let Some((_, _, (a, z), _)) = r.arg(n + 1) { let w = plain(&r.t[a..z]); let e = r.t[z].end(); let mut i = r.item(&w, k.at, e); i.kind = "todo".into(); r.out.todos.push(i) },
                    "newcommand" | "renewcommand" | "providecommand" | "DeclareMathOperator" | "newenvironment" | "newtheorem" | "NewDocumentCommand" => {
                        let m = next(&r.t, n + 1);
                        let at = if r.t.get(m).is_some_and(|k| k.kind == Kind::Open) { m + 1 } else { m };
                        if let Some(w) = r.t.get(at).copied() {
                            let args = group(&r.t, m).map(|g| next(&r.t, g.1)).and_then(|q| group(&r.t, q).filter(|_| r.t[q].kind == Kind::SquareOpen).map(|g| s[r.t[q].end()..r.t[g.0].at].to_string())).unwrap_or_default();
                            let mut i = r.item(w.text, k.at, w.end()); i.kind = star.into(); i.more = args; r.out.macros.push(i);
                        }
                    }
                    "def" => if let Some(w) = r.t.get(n + 1).copied().filter(|w| w.kind == Kind::Command) { let mut i = r.item(w.text, k.at, w.end()); i.kind = "def".into(); r.out.macros.push(i) },
                    "caption" => if let Some((_, _, (a, z), _)) = r.arg(n + 1) { let w = plain(&r.t[a..z]); if let Some(f) = open.iter().rev().find(|o| o.2 > 0).map(|o| o.2) { r.out.floats[f - 1].more = w.clone(); for l in r.out.labels.iter_mut().rev().take(4) { if l.more.is_empty() && l.from > r.out.floats[f - 1].from { l.more = w.clone() } } } },
                    "begin" => if let Some((env, ..)) = r.arg(n + 1) {
                        let mut f = 0;
                        if FLOATS.contains(&env) || r.out.macros.iter().any(|m| m.kind == "newtheorem" && m.name == env) { let mut i = r.item("", k.at, k.end()); i.kind = env.into(); if env == "frame" { let g = r.t.get(n + 4).filter(|g| g.kind == Kind::Open).and_then(|_| group(&r.t, n + 4)); if let Some((z, _)) = g { i.more = plain(&r.t[n + 5..z]) } } r.out.floats.push(i); f = r.out.floats.len() }
                        open.push((k.at, env.into(), f, braces.len()));
                    },
                    "end" => if let Some((env, _, _, z)) = r.arg(n + 1) {
                        let end = r.t[z - 1].end();
                        match open.iter().rposition(|o| o.1 == env) {
                            Some(m) => {
                                for o in open.drain(m + 1..).collect::<Vec<_>>() { let mut i = r.item(&o.1, o.0, o.0 + 6); i.kind = "begin".into(); r.out.wrong.push(i) }
                                let o = open.pop().unwrap();
                                let mut i = r.item(env, o.0, end); i.kind = "env".into();
                                if o.2 > 0 { r.out.floats[o.2 - 1].to = i.to }
                                r.out.envs.push(i);
                                if env == "document" { document = false }
                            }
                            None => { let mut i = r.item(env, k.at, end); i.kind = "end".into(); r.out.wrong.push(i) }
                        }
                    },
                    _ => {}
                }
            }
            _ => {}
        }
    }
    for b in braces.into_iter().take(3) { let mut i = r.item("{", b, b + 1); i.kind = "open".into(); r.out.wrong.push(i) }
    for o in open { let mut i = r.item(&o.1, o.0, o.0 + 6); i.kind = "begin".into(); r.out.wrong.push(i) }
    r.out.envs.sort_by_key(|e| e.from);
    r.out
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: &str = "% !TEX program = xelatex\n\\documentclass[11pt]{article}\n\\usepackage{amsmath, kotex}\n\\newcommand{\\R}[1]{x}\n\\begin{document}\n\\section{머리 \\textbf{굵은} 말}\\label{sec:a}\n\\begin{figure}\\includegraphics[width=1cm]{a/b.png}\\caption{그림}\\label{fig:x}\\end{figure}\n\\ref{sec:a}\\citep[p.~3]{k1, k2} \\input{part/one}\n\\end{document}\n";
    #[test]
    fn a_file_is_understood() {
        let i = read(S);
        assert_eq!((i.class.as_str(), i.is_root, i.program.as_str()), ("article", true, "xelatex"));
        assert_eq!(i.heads[0].name, "머리 굵은 말");
        assert_eq!(i.heads[0].line, 6);
        assert_eq!(i.packages.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["amsmath", "kotex"]);
        assert_eq!((i.labels[0].more.as_str(), i.labels[1].more.as_str(), i.labels[1].kind.as_str()), ("머리 굵은 말", "그림", "figure"));
        assert_eq!(i.cites.len(), 2);
        assert_eq!((i.macros[0].name.as_str(), i.macros[0].more.as_str()), ("\\R", "1"));
        assert_eq!(i.inputs[0].name, "part/one");
        assert!(i.wrong.is_empty(), "{:?}", i.wrong);
        // Places count as the editor does.
        let u: Vec<u16> = S.encode_utf16().collect();
        assert_eq!(String::from_utf16(&u[i.cites[1].from..i.cites[1].to]).unwrap(), "k2");
    }
    #[test]
    fn broken_pairs_are_found() {
        let k = |s: &str| read(s).wrong.iter().map(|w| format!("{}:{}", w.kind, w.name)).collect::<Vec<_>>();
        assert_eq!(k("\\begin{a}\\begin{b}\\end{a}"), ["begin:b"]);
        assert_eq!(k("x}"), ["close:}"]);
        assert_eq!(k("{x"), ["open:{"]);
        assert_eq!(k("\\end{q}"), ["end:q"]);
        assert_eq!(k("a $x\n\nb"), ["math:$"]);
        assert!(k("$a$ $$b$$ \\{ \\verb|{| % }").is_empty());
    }
}
