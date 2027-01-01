//! What may stand where the caret is: commands, environments, labels, sources, files, packages.
use crate::project::Project;
use serde_json::{json, Value};

/// name | what is put in (`#{}` = a place to fill) | package | Korean | English
const COMMANDS: &str = include_str!("commands.txt");
const ENVIRONMENTS: &str = include_str!("environments.txt");
const PACKAGES: &str = include_str!("packages.txt");
const CLASSES: [(&str, &str, &str); 14] = [("article", "짧은 글·논문", "Articles"), ("report", "장이 있는 보고서", "Reports with chapters"), ("book", "책", "Books"), ("beamer", "발표 자료", "Slides"), ("letter", "편지", "Letters"), ("oblivoir", "한국어 글", "Korean articles"), ("memoir", "책과 보고서", "Books, reports"), ("scrartcl", "유럽식 글", "Articles, European"), ("scrreprt", "유럽식 보고서", "Reports, European"), ("scrbook", "유럽식 책", "Books, European"), ("amsart", "수학 논문", "Mathematics papers"), ("IEEEtran", "IEEE 논문", "IEEE papers"), ("standalone", "그림 하나", "A single picture"), ("exam", "시험지", "Exams")];

fn rows(t: &'static str) -> impl Iterator<Item = [&'static str; 5]> { t.lines().filter(|l| !l.is_empty() && !l.starts_with("//")).map(|l| { let mut c = l.split(" | ").map(str::trim); [c.next().unwrap_or(""), c.next().unwrap_or(""), c.next().unwrap_or(""), c.next().unwrap_or(""), c.next().unwrap_or("")] }) }
/// The package that brings a command or environment, if it is not part of LaTeX.
pub fn package_of(name: &str) -> Option<&'static str> {
    let n = name.trim_start_matches('\\');
    rows(COMMANDS).find(|c| c[0].trim_start_matches('\\') == n).or_else(|| rows(ENVIRONMENTS).find(|c| c[0] == n)).map(|c| c[2]).filter(|p| !p.is_empty())
}
pub fn packages() -> Vec<Value> { rows(PACKAGES).map(|c| json!({ "name": c[0], "ko": c[1], "en": c[2] })).collect() }

/// `before` is the text up to the caret. → { from: letters to replace before the caret, options }
pub fn at(p: &Project, main: &str, path: &str, before: &str) -> Value {
    let line = before.rsplit('\n').next().unwrap_or("");
    let units = |s: &str| s.encode_utf16().count();
    // Inside the braces of a command: \cite[…]{a, b|
    if let Some(open) = line.rfind('{').filter(|o| !line[*o..].contains('}')) {
        let mut head = line[..open].trim_end();
        while head.ends_with(']') { match head.rfind('[') { Some(i) => head = head[..i].trim_end(), None => break } }
        let name = head.rfind('\\').map(|i| head[i + 1..].trim_end_matches('*')).unwrap_or("");
        let typed = line[open + 1..].rsplit(',').next().unwrap_or("").trim_start();
        let give = |o: Vec<Value>| json!({ "from": units(typed), "kind": name, "options": o });
        if name.contains("cite") { return give(p.sources(main).iter().map(|e| { let f = |k: &str| e["fields"][k].as_str().unwrap_or(""); let who: Vec<&str> = ["author", "year"].into_iter().map(f).filter(|s| !s.is_empty()).collect(); let who = who.join(", "); json!({ "label": e["key"], "type": "source", "detail": who, "info": f("title") }) }).collect()) }
        if name.ends_with("ref") || name == "Cref" { return give(p.labels(main).iter().map(|l| json!({ "label": l["name"], "type": "label", "detail": l["kind"], "info": l["more"] })).collect()) }
        if matches!(name, "begin" | "end") {
            let own = p.macros(main).into_iter().filter(|m| matches!(m["kind"].as_str(), Some("newtheorem" | "newenvironment"))).map(|m| json!({ "label": m["name"], "type": "env", "own": true }));
            return give(rows(ENVIRONMENTS).map(|c| json!({ "label": c[0], "type": "env", "body": if name == "begin" { c[1] } else { "" }, "package": c[2], "ko": c[3], "en": c[4] })).chain(own).collect());
        }
        let ends = |list: &[&str], cut: bool| -> Vec<Value> { let base = crate::util::folder(main); p.names.iter().filter(|n| list.iter().any(|e| n.to_lowercase().ends_with(e)) && *n != path).map(|n| { let r = n.strip_prefix(base).filter(|_| !base.is_empty()).map_or(n.as_str(), |r| r.trim_start_matches('/')); let r = if cut { r.rsplit_once('.').map_or(r, |x| x.0) } else { r }; json!({ "label": r, "type": "file" }) }).collect() };
        match name {
            "input" | "include" | "subfile" => return give(ends(&[".tex"], true)),
            "includegraphics" => return give(ends(&[".png", ".jpg", ".jpeg", ".pdf", ".eps"], false)),
            "bibliography" => return give(ends(&[".bib"], true)),
            "addbibresource" => return give(ends(&[".bib"], false)),
            "bibliographystyle" => return give(["plain", "unsrt", "alpha", "abbrv", "apalike", "ieeetr", "acm", "siam", "plainnat", "abbrvnat", "unsrtnat"].iter().map(|s| json!({ "label": s, "type": "file" })).collect()),
            "usepackage" | "RequirePackage" => return give(rows(PACKAGES).map(|c| json!({ "label": c[0], "type": "package", "ko": c[1], "en": c[2] })).collect()),
            "documentclass" => return give(CLASSES.iter().map(|c| json!({ "label": c.0, "type": "package", "ko": c.1, "en": c.2 })).collect()),
            "pagestyle" | "thispagestyle" => return give(["plain", "empty", "headings", "myheadings", "fancy"].iter().map(|s| json!({ "label": s, "type": "file" })).collect()),
            _ => {}
        }
    }
    // A command: \sec|
    if let Some(b) = line.rfind('\\') {
        let typed = &line[b..];
        let slashes = line[..b].bytes().rev().take_while(|c| *c == b'\\').count();
        if slashes % 2 == 0 && typed[1..].bytes().all(|c| c.is_ascii_alphabetic() || c == b'@' || c == b'*') {
            let mut seen = std::collections::HashSet::new();
            let own: Vec<Value> = p.macros(main).into_iter().filter(|m| m["name"].as_str().is_some_and(|n| n.starts_with('\\'))).filter(|m| seen.insert(m["name"].as_str().unwrap().to_string())).map(|m| { let n: usize = m["more"].as_str().and_then(|n| n.parse().ok()).unwrap_or(0); json!({ "label": m["name"], "type": "command", "apply": format!("{}{}", m["name"].as_str().unwrap(), "{#{}}".repeat(n)), "own": true }) }).collect();
            let all = rows(COMMANDS).map(|c| json!({ "label": c[0], "type": "command", "apply": if c[1].is_empty() { c[0] } else { c[1] }, "package": c[2], "ko": c[3], "en": c[4] }));
            return json!({ "from": units(typed), "kind": "command", "options": own.into_iter().chain(all).collect::<Vec<_>>() });
        }
    }
    Value::Null
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn places_are_known() {
        let mut p = Project::default();
        p.set("main.tex", "\\documentclass{article}\\newcommand{\\vv}[2]{}\\label{eq:하나}\\bibliography{r}\\input{part}");
        p.set("r.bib", "@book{k1, title={T}, author={A}}"); p.set("part.tex", "x"); p.names.push("a/b.png".into());
        let l = |b: &str| { let v = at(&p, "main.tex", "main.tex", b); (v["from"].as_u64().unwrap_or(99), v["options"].as_array().map(|o| o.iter().filter_map(|o| o["label"].as_str()).map(String::from).collect::<Vec<_>>()).unwrap_or_default()) };
        assert_eq!(l("see \\citep[3]{x, k"), (1, vec!["k1".into()]));
        assert_eq!(l("\\ref{eq:하").1, ["eq:하나"]);
        assert_eq!(l("\\includegraphics[width=1cm]{").1, ["a/b.png"]);
        assert_eq!(l("\\input{").1, ["part"]);
        assert!(l("\\begin{it").1.contains(&"itemize".into()));
        let c = l("a \\se"); assert_eq!(c.0, 3); assert!(c.1.contains(&"\\section".into()) && c.1.contains(&"\\vv".into()));
        assert_eq!(l("a \\\\").0, 99); assert_eq!(l("plain").0, 99);
        assert_eq!(package_of("\\toprule"), Some("booktabs"));
    }
    #[test]
    fn the_lists_are_whole() {
        for t in [COMMANDS, ENVIRONMENTS] { for (n, c) in rows(t).enumerate() { assert!(!c[0].is_empty() && !c[3].is_empty() && !c[4].is_empty(), "line {n}: {c:?}") } }
        let mut n: Vec<_> = rows(COMMANDS).map(|c| c[0]).collect(); let k = n.len(); n.sort(); n.dedup(); assert_eq!(n.len(), k, "a command is there twice");
        for c in rows(COMMANDS) { assert!(crate::read::read(&c[1].replace("#{}", "x")).wrong.iter().all(|w| w.kind == "begin" || w.kind == "end"), "{c:?}") }
    }
}
