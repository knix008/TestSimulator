//! The project's symbol database (Source Insight): every file's symbols and identifier occurrences, and the questions
//! asked of them — find a symbol, its definitions, its references, who calls it and what it calls, the class
//! hierarchy, completion words, and the file list. Files are added as text (`indexFile`); the desktop backend reads
//! and adds whole folders itself, the browser adds what the user opened.
use crate::lang::{self, Language};
use crate::lexer::{lex, Kind};
use crate::symbols::{self, is_callable, is_type, Symbol};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

pub struct FileEntry {
    pub path: String,
    pub lang: &'static Language,
    pub symbols: Vec<Symbol>,
    /// identifier → occurrences packed as (line << 12 | min(col, 4095)); lines and columns of code, not comments.
    pub idents: HashMap<String, Vec<u64>>,
    pub text: String,
    pub line_starts: Vec<u32>,
    pub size: usize,
    pub stamp: u64,
}

impl FileEntry {
    pub fn line_text(&self, line: u32) -> &str {
        let i = (line.max(1) - 1) as usize;
        if i >= self.line_starts.len() {
            return "";
        }
        let s = self.line_starts[i] as usize;
        let e = self.line_starts.get(i + 1).map(|&e| e as usize).unwrap_or(self.text.len());
        self.text[s..e].trim_end_matches(['\n', '\r'])
    }
}

#[derive(Default)]
pub struct Index {
    pub files: BTreeMap<String, FileEntry>,
    /// symbol name → files that define it (for quick lookups)
    by_name: HashMap<String, HashSet<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit<'a> {
    pub path: &'a str,
    pub line: u32,
    pub col: u32,
    pub text: String,
}

/// Paths compare case-insensitively on Windows-style input; the index keys keep what was given.
pub fn norm(path: &str) -> String {
    path.replace('\\', "/")
}

const MAX_TEXT: usize = 32 << 20;

impl Index {
    pub fn add(&mut self, path: &str, text: String, lang_id: Option<&str>, stamp: u64) -> &FileEntry {
        let entry = prepare(path, text, lang_id, stamp);
        self.insert(entry)
    }

    /// Adds a file parsed by `prepare` (which the desktop backend runs on several threads).
    pub fn insert(&mut self, entry: FileEntry) -> &FileEntry {
        let key = entry.path.clone();
        self.remove(&key);
        for s in &entry.symbols {
            self.by_name.entry(s.name.clone()).or_default().insert(key.clone());
        }
        self.files.insert(key.clone(), entry);
        self.files.get(&key).unwrap()
    }

    /// Every symbol name with its most telling kind (the editor colours identifiers by it).
    pub fn symbol_names(&self, limit: usize) -> serde_json::Map<String, Value> {
        let rank = |k: &str| match k {
            "class" | "struct" | "interface" | "trait" | "enum" | "union" | "typedef" => 0,
            "function" | "method" | "procedure" => 1,
            "macro" => 2,
            "constant" | "enumerator" => 3,
            "prototype" => 4,
            _ => 5,
        };
        let mut best: HashMap<&str, &str> = HashMap::new();
        for f in self.files.values() {
            for s in &f.symbols {
                if matches!(s.kind, "heading" | "key" | "section" | "selector" | "element" | "label") {
                    continue;
                }
                let e = best.entry(s.name.as_str()).or_insert(s.kind);
                if rank(s.kind) < rank(e) {
                    *e = s.kind;
                }
            }
        }
        best.into_iter().take(limit).map(|(n, k)| (n.to_string(), json!(k))).collect()
    }

    pub fn remove(&mut self, path: &str) -> bool {
        let key = norm(path);
        if let Some(old) = self.files.remove(&key) {
            for s in &old.symbols {
                if let Some(set) = self.by_name.get_mut(&s.name) {
                    set.remove(&key);
                    if set.is_empty() {
                        self.by_name.remove(&s.name);
                    }
                }
            }
            true
        } else {
            false
        }
    }

    pub fn clear(&mut self) {
        self.files.clear();
        self.by_name.clear();
    }

    pub fn stats(&self) -> Value {
        let symbols: usize = self.files.values().map(|f| f.symbols.len()).sum();
        let bytes: usize = self.files.values().map(|f| f.size).sum();
        let mut langs: BTreeMap<&str, usize> = BTreeMap::new();
        for f in self.files.values() {
            *langs.entry(f.lang.name).or_default() += 1;
        }
        let mut kinds: BTreeMap<&str, usize> = BTreeMap::new();
        for f in self.files.values() {
            for s in &f.symbols {
                *kinds.entry(s.kind).or_default() += 1;
            }
        }
        json!({ "files": self.files.len(), "symbols": symbols, "bytes": bytes, "languages": langs, "kinds": kinds })
    }

    fn sym_json(f: &FileEntry, s: &Symbol) -> Value {
        json!({
            "name": s.name, "kind": s.kind, "path": f.path, "line": s.line, "col": s.col, "endLine": s.end_line,
            "parent": s.parent, "signature": s.signature, "lang": f.lang.id, "bases": s.bases,
        })
    }

    /// Symbols whose name matches the query: exact, prefix, word part, substring, then letters in order (fuzzy).
    pub fn search(&self, query: &str, kinds: &[String], limit: usize, path_filter: Option<&str>) -> Value {
        let q = query.trim();
        let ql = q.to_lowercase();
        let mut hits: Vec<(u32, &FileEntry, &Symbol)> = Vec::new();
        for f in self.files.values() {
            if let Some(pf) = path_filter {
                if !f.path.to_lowercase().contains(&pf.to_lowercase()) {
                    continue;
                }
            }
            for s in &f.symbols {
                if !kinds.is_empty() && !kinds.iter().any(|k| k == s.kind) {
                    continue;
                }
                let score = if q.is_empty() { Some(50) } else { score(&s.name, q, &ql) };
                if let Some(sc) = score {
                    hits.push((sc, f, s));
                }
            }
        }
        hits.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.2.name.len().cmp(&b.2.name.len())).then_with(|| a.2.name.cmp(&b.2.name)).then_with(|| a.1.path.cmp(&b.1.path)).then(a.2.line.cmp(&b.2.line)));
        let total = hits.len();
        let items: Vec<Value> = hits.into_iter().take(limit).map(|(sc, f, s)| {
            let mut v = Self::sym_json(f, s);
            v["score"] = json!(sc);
            v
        }).collect();
        json!({ "items": items, "total": total })
    }

    /// Where a name is defined (definitions first, then prototypes), nearest the given file first.
    pub fn definitions(&self, name: &str, from: Option<&str>) -> Vec<Value> {
        let mut out: Vec<(u8, &FileEntry, &Symbol)> = Vec::new();
        let from = from.map(norm);
        if let Some(paths) = self.by_name.get(name) {
            for p in paths {
                if let Some(f) = self.files.get(p) {
                    for s in f.symbols.iter().filter(|s| s.name == name) {
                        let mut rank: u8 = match s.kind {
                            "prototype" => 4,
                            "variable" | "field" | "key" => 3,
                            "typedef" | "macro" => 1,
                            _ => 0,
                        };
                        if from.as_deref() != Some(f.path.as_str()) {
                            rank += 1;
                        }
                        out.push((rank, f, s));
                    }
                }
            }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.path.cmp(&b.1.path)).then(a.2.line.cmp(&b.2.line)));
        out.into_iter().map(|(_, f, s)| Self::sym_json(f, s)).collect()
    }

    /// Every use of an identifier in code (not comments or strings), with the line's text.
    pub fn references(&self, name: &str, limit: usize) -> (Vec<Value>, usize) {
        let mut out = Vec::new();
        let mut total = 0;
        for f in self.files.values() {
            if let Some(occ) = f.idents.get(name) {
                total += occ.len();
                for &o in occ {
                    if out.len() >= limit {
                        break;
                    }
                    let line = (o >> 12) as u32;
                    let col = (o & 4095) as u32;
                    let is_def = f.symbols.iter().any(|s| s.line == line && s.col == col && s.name == name);
                    let owner = owner_of(f, line).map(|s| s.name.clone());
                    out.push(json!({ "path": f.path, "line": line, "col": col, "len": name.encode_utf16().count(), "text": f.line_text(line).trim_end(), "definition": is_def, "in": owner }));
                }
            }
        }
        (out, total)
    }

    /// Functions that call `name` (each with where the call is).
    pub fn callers(&self, name: &str, limit: usize) -> Vec<Value> {
        let mut out = Vec::new();
        for f in self.files.values() {
            for s in f.symbols.iter().filter(|s| is_callable(s.kind) && s.calls.iter().any(|c| c == name || c.strip_suffix('!') == Some(name))) {
                if out.len() >= limit {
                    return out;
                }
                // the first line inside the function that uses the name
                let at = f.idents.get(name).and_then(|occ| occ.iter().map(|&o| (o >> 12) as u32).find(|&l| l >= s.line && l <= s.end_line.max(s.line)));
                let mut v = Self::sym_json(f, s);
                v["callLine"] = json!(at);
                out.push(v);
            }
        }
        out
    }

    /// What a function calls: the names, resolved to their definitions where the project has them.
    pub fn callees(&self, name: &str, path: Option<&str>, limit: usize) -> Vec<Value> {
        let path = path.map(norm);
        let mut calls: Vec<&str> = Vec::new();
        let mut seen = HashSet::new();
        for f in self.files.values() {
            if path.as_deref().is_some_and(|p| p != f.path) && self.files.contains_key(path.as_deref().unwrap_or("")) {
                continue;
            }
            for s in f.symbols.iter().filter(|s| s.name == name && is_callable(s.kind)) {
                for c in &s.calls {
                    if seen.insert(c.as_str()) {
                        calls.push(c);
                    }
                }
            }
        }
        calls.into_iter().take(limit).map(|c| {
            let defs = self.definitions(c.trim_end_matches('!'), path.as_deref());
            let def = defs.into_iter().find(|d| d["kind"] != "prototype").or_else(|| self.definitions(c, None).into_iter().next());
            json!({ "name": c, "definition": def })
        }).collect()
    }

    /// Base classes (up the tree) and derived classes (down) of a type.
    pub fn hierarchy(&self, name: &str) -> Value {
        let types: Vec<(&FileEntry, &Symbol)> = self.files.values().flat_map(|f| f.symbols.iter().filter(|s| is_type(s.kind)).map(move |s| (f, s))).collect();
        let short = |b: &str| b.rsplit(['.', ':']).next().unwrap_or(b).to_string();
        let up = |n: &str| -> Vec<String> {
            let mut v = Vec::new();
            for (_, s) in types.iter().filter(|(_, s)| s.name == n) {
                for b in &s.bases {
                    let b = short(b);
                    if !v.contains(&b) {
                        v.push(b);
                    }
                }
            }
            v
        };
        let down = |n: &str| -> Vec<String> {
            let mut v = Vec::new();
            for (_, s) in types.iter() {
                if s.bases.iter().any(|b| short(b) == n) && !v.contains(&s.name) {
                    v.push(s.name.clone());
                }
            }
            v
        };
        fn tree(n: &str, f: &dyn Fn(&str) -> Vec<String>, depth: usize, seen: &mut HashSet<String>) -> Value {
            if depth > 12 || !seen.insert(n.to_string()) {
                return json!({ "name": n, "children": [] });
            }
            let kids: Vec<Value> = f(n).iter().map(|k| tree(k, f, depth + 1, seen)).collect();
            json!({ "name": n, "children": kids })
        }
        let def = types.iter().find(|(_, s)| s.name == name).map(|(f, s)| Self::sym_json(f, s));
        let mut seen = HashSet::new();
        let bases = tree(name, &up, 0, &mut seen);
        let mut seen = HashSet::new();
        let derived = tree(name, &down, 0, &mut seen);
        // members of the type
        let members: Vec<Value> = self.files.values().flat_map(|f| f.symbols.iter().filter(|s| s.parent.as_deref().is_some_and(|p| p == name || p.ends_with(&format!("::{name}")) || p.ends_with(&format!(".{name}")))).map(move |s| Self::sym_json(f, s))).take(500).collect();
        json!({ "name": name, "definition": def, "bases": bases["children"], "derived": derived["children"], "members": members })
    }

    /// The call tree below (callees) or above (callers) a function, to a depth.
    pub fn call_tree(&self, name: &str, up: bool, depth: usize) -> Value {
        fn walk(ix: &Index, name: &str, up: bool, depth: usize, seen: &mut HashSet<String>) -> Value {
            let kids: Vec<Value> = if depth == 0 || !seen.insert(name.to_string()) {
                vec![]
            } else if up {
                ix.callers(name, 60).into_iter().map(|c| {
                    let n = c["name"].as_str().unwrap_or("").to_string();
                    let mut v = walk(ix, &n, up, depth - 1, seen);
                    v["at"] = c;
                    v
                }).collect()
            } else {
                ix.callees(name, None, 80).into_iter().filter(|c| c["definition"].is_object()).map(|c| {
                    let n = c["name"].as_str().unwrap_or("").to_string();
                    let mut v = walk(ix, &n, up, depth - 1, seen);
                    v["at"] = c["definition"].clone();
                    v
                }).collect()
            };
            json!({ "name": name, "children": kids })
        }
        let mut seen = HashSet::new();
        walk(self, name, up, depth.min(8), &mut seen)
    }

    /// Completion: symbol names and identifiers starting with the prefix (case-insensitive), most used first.
    pub fn complete(&self, prefix: &str, limit: usize) -> Vec<Value> {
        let pl = prefix.to_lowercase();
        let mut seen: HashMap<String, (usize, Option<&Symbol>, Option<&str>)> = HashMap::new();
        for f in self.files.values() {
            for s in &f.symbols {
                if s.name.to_lowercase().starts_with(&pl) && s.name != prefix {
                    let e = seen.entry(s.name.clone()).or_insert((0, None, None));
                    e.0 += 10;
                    if e.1.is_none() {
                        e.1 = Some(s);
                        e.2 = Some(&f.path);
                    }
                }
            }
            for (w, occ) in &f.idents {
                if w.to_lowercase().starts_with(&pl) && w != prefix {
                    seen.entry(w.clone()).or_insert((0, None, None)).0 += occ.len();
                }
            }
        }
        let mut v: Vec<_> = seen.into_iter().collect();
        v.sort_by(|a, b| b.1 .0.cmp(&a.1 .0).then(a.0.len().cmp(&b.0.len())).then(a.0.cmp(&b.0)));
        v.into_iter().take(limit).map(|(name, (count, sym, path))| match sym {
            Some(s) => json!({ "label": name, "kind": s.kind, "detail": s.signature, "path": path, "count": count }),
            None => json!({ "label": name, "kind": "word", "count": count }),
        }).collect()
    }

    pub fn file_list(&self) -> Vec<Value> {
        self.files.values().map(|f| json!({ "path": f.path, "lang": f.lang.id, "size": f.size, "symbols": f.symbols.len(), "lines": f.line_starts.len() })).collect()
    }

    /// The source lines of a symbol's definition (the context window).
    pub fn snippet(&self, path: &str, line: u32, end_line: u32, max: u32) -> Value {
        let Some(f) = self.files.get(&norm(path)) else { return Value::Null };
        let end = end_line.max(line).min(line + max.max(1) - 1).min(f.line_starts.len() as u32);
        let text: Vec<&str> = (line..=end).map(|l| f.line_text(l)).collect();
        json!({ "path": f.path, "lang": f.lang.id, "line": line, "endLine": end, "text": text.join("\n"), "truncated": end < end_line })
    }
}

/// Parses a file into an index entry (no lock needed).
pub fn prepare(path: &str, text: String, lang_id: Option<&str>, stamp: u64) -> FileEntry {
    let key = norm(path);
    let first_line = text.lines().next().unwrap_or("");
    let lang = lang_id.and_then(lang::by_id).unwrap_or_else(|| lang::detect(&key, first_line));
    let text = if text.len() > MAX_TEXT { text[..floor_char(&text, MAX_TEXT)].to_string() } else { text };
    let symbols = symbols::parse(&text, lang);
    let mut idents: HashMap<String, Vec<u64>> = HashMap::new();
    {
        let lx = lex(&text, lang);
        for t in lx.toks.iter().filter(|t| t.kind == Kind::Ident) {
            let w = lx.text(t);
            if w.len() < 2 || w.len() > 128 {
                continue;
            }
            let v = idents.entry(w.to_string()).or_default();
            if v.len() < 20000 {
                v.push(((t.line as u64) << 12) | (t.col.min(4095) as u64));
            }
        }
    }
    let size = text.len();
    let line_starts = crate::lexer::line_starts(&text);
    FileEntry { path: key, lang, symbols, idents, text, line_starts, size, stamp }
}

fn floor_char(s: &str, mut i: usize) -> usize {
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// The innermost callable or type around a line.
pub fn owner_of(f: &FileEntry, line: u32) -> Option<&Symbol> {
    f.symbols.iter().filter(|s| (is_callable(s.kind) || is_type(s.kind) || s.kind == "namespace") && s.line <= line && s.end_line >= line).max_by_key(|s| (s.depth, s.line))
}

/// Lower is better; None when the name does not match.
pub fn score(name: &str, q: &str, ql: &str) -> Option<u32> {
    if name == q {
        return Some(0);
    }
    let nl = name.to_lowercase();
    if nl == ql {
        return Some(1);
    }
    if name.starts_with(q) {
        return Some(2);
    }
    if nl.starts_with(ql) {
        return Some(3);
    }
    // the start of a word part: getUserName ← "user", get_user_name ← "user"
    let bytes: Vec<char> = name.chars().collect();
    let mut parts = vec![0usize];
    for i in 1..bytes.len() {
        if (bytes[i].is_uppercase() && bytes[i - 1].is_lowercase()) || bytes[i - 1] == '_' || bytes[i - 1] == '.' || bytes[i - 1] == ':' {
            parts.push(i);
        }
    }
    let lower: Vec<char> = nl.chars().collect();
    let qc: Vec<char> = ql.chars().collect();
    if parts.iter().any(|&p| lower[p..].starts_with(&qc)) {
        return Some(4);
    }
    if nl.contains(ql) {
        return Some(5);
    }
    // initials: gun ← getUserName
    let initials: String = parts.iter().map(|&p| lower[p]).collect();
    if initials.starts_with(ql) && ql.len() >= 2 {
        return Some(6);
    }
    // letters in order
    let mut it = lower.iter();
    if qc.iter().all(|c| it.any(|x| x == c)) && ql.len() >= 2 {
        return Some(8);
    }
    None
}
