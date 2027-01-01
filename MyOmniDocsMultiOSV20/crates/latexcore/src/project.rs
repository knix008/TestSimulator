//! The files of a project together: the outline over all \input files, every label and source, and what points nowhere.
use crate::bib::{self, Entry};
use crate::read::{read, Info, Item};
use crate::util::{folder, tidy};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub struct Project {
    pub files: BTreeMap<String, Info>,
    pub bibs: BTreeMap<String, Vec<Entry>>,
    /// Every file there is, also pictures.
    pub names: Vec<String>,
}
impl Project {
    pub fn set(&mut self, path: &str, text: &str) {
        let path = tidy(path);
        if path.to_lowercase().ends_with(".bib") { self.bibs.insert(path.clone(), bib::parse(text)); } else { self.files.insert(path.clone(), read(text)); }
        if !self.names.contains(&path) { self.names.push(path) }
    }
    pub fn remove(&mut self, path: &str) {
        let path = tidy(path);
        self.files.remove(&path); self.bibs.remove(&path); self.names.retain(|n| *n != path);
    }
    fn there(&self, path: &str) -> Option<String> { let low = path.to_lowercase(); self.names.iter().find(|n| **n == path).or_else(|| self.names.iter().find(|n| n.to_lowercase() == low)).cloned() }
    /// The file an \input means: beside the main file or beside the file it stands in.
    pub fn target(&self, main: &str, from: &str, name: &str, ends: &[&str]) -> Option<String> {
        for base in [folder(main), folder(from)] {
            let p = tidy(&format!("{base}/{name}"));
            for e in std::iter::once(&"").chain(ends) { if let Some(f) = self.there(&format!("{p}{e}")) { return Some(f) } }
        }
        None
    }
    /// The file one begins with: what `path` names as its root, the file that takes it in, or the usual names.
    pub fn main_of(&self, path: &str) -> String {
        let path = tidy(path);
        if let Some(i) = self.files.get(&path) {
            if !i.root.is_empty() { if let Some(r) = self.there(&tidy(&format!("{}/{}", folder(&path), i.root))) { return r } }
            if i.is_root { return path }
        }
        let roots: Vec<&String> = self.files.iter().filter(|f| f.1.is_root).map(|f| f.0).collect();
        if let Some(r) = roots.iter().find(|r| self.all(r).contains(&path)) { return r.to_string() }
        let usual = |r: &&&String| { let n = r.rsplit('/').next().unwrap_or("").to_lowercase(); ["main.tex", "thesis.tex", "paper.tex", "report.tex", "book.tex"].iter().position(|u| *u == n).unwrap_or(9) * 100 + r.matches('/').count() };
        roots.iter().min_by_key(usual).map(|r| r.to_string()).unwrap_or(path)
    }
    /// The main file and everything it takes in, in reading order.
    pub fn all(&self, main: &str) -> Vec<String> {
        let mut out = vec![];
        self.walk(main, &tidy(main), &mut out);
        out
    }
    fn walk(&self, main: &str, path: &str, out: &mut Vec<String>) {
        if out.iter().any(|p| p == path) { return }
        let Some(i) = self.files.get(path) else { return };
        out.push(path.into());
        for x in &i.inputs { if let Some(f) = self.target(main, path, &x.name, &[".tex"]) { self.walk(main, &f, out) } }
    }
    /// Headings of the whole document, those of an \input file where it is taken in.
    pub fn outline(&self, main: &str) -> Value {
        let mut out = vec![];
        self.heads(main, &tidy(main), &mut vec![], &mut out);
        let least = out.iter().filter_map(|h| h["level"].as_i64()).min().unwrap_or(1);
        for h in &mut out { h["depth"] = json!(h["level"].as_i64().unwrap_or(1) - least) }
        json!(out)
    }
    fn heads(&self, main: &str, path: &str, seen: &mut Vec<String>, out: &mut Vec<Value>) {
        if seen.iter().any(|p| p == path) { return }
        let Some(i) = self.files.get(path) else { return };
        seen.push(path.into());
        let mut all: Vec<(&Item, bool)> = i.heads.iter().map(|h| (h, false)).chain(i.inputs.iter().map(|h| (h, true))).collect();
        all.sort_by_key(|x| x.0.from);
        for (h, input) in all {
            if input { if let Some(f) = self.target(main, path, &h.name, &[".tex"]) { self.heads(main, &f, seen, out) } } else { out.push(json!({ "name": h.name, "level": h.level, "kind": h.kind, "file": path, "line": h.line, "from": h.from })) }
        }
    }
    fn gather(&self, main: &str, f: impl Fn(&Info) -> &Vec<Item>) -> Vec<Value> {
        self.all(main).iter().flat_map(|p| f(&self.files[p]).iter().map(|i| { let mut v = json!(i); v["file"] = json!(p); v }).collect::<Vec<_>>()).collect()
    }
    pub fn labels(&self, main: &str) -> Vec<Value> {
        let mut used: BTreeMap<&str, usize> = BTreeMap::new();
        for p in self.all(main) { for r in &self.files.get(&p).unwrap().refs { *used.entry(self.files[&p].refs.iter().find(|x| x.name == r.name).unwrap().name.as_str()).or_default() += 1 } }
        self.gather(main, |i| &i.labels).into_iter().map(|mut v| { v["used"] = json!(used.get(v["name"].as_str().unwrap_or("")).copied().unwrap_or(0)); v }).collect()
    }
    pub fn floats(&self, main: &str) -> Vec<Value> { self.gather(main, |i| &i.floats) }
    pub fn todos(&self, main: &str) -> Vec<Value> { self.gather(main, |i| &i.todos) }
    pub fn macros(&self, main: &str) -> Vec<Value> { self.gather(main, |i| &i.macros) }
    pub fn packages(&self, main: &str) -> Vec<Value> { self.gather(main, |i| &i.packages) }
    /// The sources of the document: entries of its .bib files and its \bibitems.
    pub fn sources(&self, main: &str) -> Vec<Value> {
        let mut cited: BTreeMap<String, usize> = BTreeMap::new();
        for p in self.all(main) { for c in &self.files[&p].cites { *cited.entry(c.name.clone()).or_default() += 1 } }
        let mut out = vec![];
        for f in self.bib_files(main) { for e in &self.bibs[&f] { let mut v = json!(e); v["file"] = json!(f); v["used"] = json!(cited.get(&e.key).copied().unwrap_or(0)); out.push(v) } }
        for mut v in self.gather(main, |i| &i.entries) { v["key"] = v["name"].clone(); v["used"] = json!(cited.get(v["name"].as_str().unwrap_or("")).copied().unwrap_or(0)); v["fields"] = json!({}); out.push(v) }
        out
    }
    pub fn bib_files(&self, main: &str) -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for p in self.all(main) { for b in &self.files[&p].bibs { if let Some(f) = self.target(main, &p, &b.name, &[".bib"]) { if self.bibs.contains_key(&f) && !out.contains(&f) { out.push(f) } } } }
        out
    }
    /// What is wrong and can be seen without typesetting.
    pub fn problems(&self, main: &str) -> Vec<Value> {
        let mut out = vec![];
        let all = self.all(main);
        let labels: Vec<(&str, &str, &Item)> = all.iter().flat_map(|p| self.files[p].labels.iter().map(move |l| (l.name.as_str(), p.as_str(), l))).collect();
        let known: BTreeSet<&str> = labels.iter().map(|l| l.0).collect();
        let bibs = self.bib_files(main);
        let keys: BTreeSet<&str> = bibs.iter().flat_map(|b| self.bibs[b].iter().map(|e| e.key.as_str())).chain(all.iter().flat_map(|p| self.files[p].entries.iter().map(|e| e.name.as_str()))).collect();
        let mut say = |file: &str, i: &Item, level: &str, code: &str| out.push(json!({ "file": file, "line": i.line, "from": i.from, "to": i.to, "level": level, "code": code, "name": i.name }));
        let ends_pic = [".png", ".jpg", ".jpeg", ".pdf", ".eps", ".PNG", ".JPG"];
        let example = |n: &str| n.starts_with("example-image");
        for p in &all {
            let i = &self.files[p];
            for w in &i.wrong { say(p, w, "error", &format!("wrong_{}", w.kind)) }
            for r in &i.refs { if !known.contains(r.name.as_str()) && !r.name.contains(['#', '\\']) { say(p, r, "warning", "no_label") } }
            for c in &i.cites { if !keys.contains(c.name.as_str()) && !c.name.contains(['#', '\\']) { say(p, c, "warning", "no_source") } }
            for x in &i.inputs { if !x.name.contains(['#', '\\']) && self.target(main, p, &x.name, &[".tex"]).is_none() { say(p, x, "error", "no_file") } }
            for x in &i.pictures { if !x.name.contains(['#', '\\']) && !example(&x.name) && !self.picture_there(main, p, &x.name, &ends_pic) { say(p, x, "warning", "no_picture") } }
            for x in &i.bibs { if self.target(main, p, &x.name, &[".bib"]).is_none() { say(p, x, "warning", "no_bib") } }
        }
        let mut seen = BTreeSet::new();
        for (n, p, i) in &labels { if !seen.insert(*n) { say(p, i, "warning", "twice_label") } }
        for b in &bibs { let mut seen = BTreeSet::new(); for e in &self.bibs[b] { if !seen.insert(&e.key) { out.push(json!({ "file": b, "line": e.line, "from": e.from, "to": e.from, "level": "warning", "code": "twice_source", "name": e.key })) } } }
        out
    }
    /// \graphicspath is not carried out: a picture of that name anywhere will do.
    fn picture_there(&self, main: &str, p: &str, name: &str, ends: &[&str]) -> bool {
        self.target(main, p, name, ends).is_some() || { let n = tidy(name).to_lowercase(); self.names.iter().any(|f| { let f = f.to_lowercase(); f.ends_with(&format!("/{n}")) || ends.iter().any(|e| f.ends_with(&format!("/{n}{e}"))) }) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn some() -> Project {
        let mut p = Project::default();
        p.set("main.tex", "\\documentclass{book}\\begin{document}\\chapter{하나}\\input{ch/a}\\chapter{끝}\\bibliography{refs}\\end{document}");
        p.set("ch/a.tex", "\\section{안}\\label{a}\\ref{a}\\ref{b}\\cite{k}\\cite{없음}\\includegraphics{pic}");
        p.set("refs.bib", "@book{k, title={T}, author={A and B}, year=2020}\n@misc{k, title={U}}");
        p
    }
    #[test]
    fn files_make_one_document() {
        let p = some();
        assert_eq!(p.main_of("ch/a.tex"), "main.tex");
        let o = p.outline("main.tex");
        assert_eq!(o.as_array().unwrap().iter().map(|h| (h["name"].as_str().unwrap(), h["depth"].as_i64().unwrap())).collect::<Vec<_>>(), [("하나", 0), ("안", 1), ("끝", 0)]);
        let codes: Vec<String> = p.problems("main.tex").iter().map(|x| format!("{}:{}", x["code"].as_str().unwrap(), x["name"].as_str().unwrap())).collect();
        assert_eq!(codes, ["no_label:b", "no_source:없음", "no_picture:pic", "twice_source:k"]);
        assert_eq!(p.labels("main.tex")[0]["used"], 1);
        assert_eq!(p.sources("main.tex")[0]["used"], 1);
    }
}
