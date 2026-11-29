//! The JSON API of the core. The page calls `Engine::call(method, args)`: on the desktop through the Tauri command
//! `core_call` (src-tauri/src/srccmd.rs, which also scans project folders and searches files on disk), on the web
//! through crates/srcwasm. Positions are 1-based lines and UTF-16 columns; byte data is base64.
//!
//! Languages: languages · detectLanguage · parse · kinds
//! Project index: indexFile · indexFiles · indexRemove · indexRename · indexClear · indexStats · projectFiles · outline ·
//!   symbolSearch · definitions · references · callers · callees · callTree · hierarchy · complete · snippet ·
//!   renameText · searchIndex
//! Text: searchText · replaceText · textOp · textOps · textStats · formatJson · formatXml · reindent · diff · hash
//! Encodings: encodings · decode · encode · unmappable
use crate::index::{norm, Index};
use crate::search::{find_all, match_json, replace_all, Filter, Pattern};
use crate::{diff, encoding, format, hash, lang, symbols, textops};
use base64::Engine as _;
use serde_json::{json, Value};

pub type Progress<'a> = dyn FnMut(u64, u64) -> bool + 'a;

#[derive(Default)]
pub struct Engine {
    pub index: Index,
}

fn s<'a>(a: &'a Value, k: &str) -> &'a str {
    a.get(k).and_then(Value::as_str).unwrap_or("")
}
fn opt<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str).filter(|x| !x.is_empty())
}
fn n(a: &Value, k: &str, d: u64) -> u64 {
    a.get(k).and_then(Value::as_u64).unwrap_or(d)
}
fn b(a: &Value, k: &str) -> bool {
    a.get(k).and_then(Value::as_bool).unwrap_or(false)
}
fn b64(text: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(text).map_err(|e| format!("base64: {e}"))
}
pub fn to_b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn lang_json(l: &lang::Language) -> Value {
    json!({ "id": l.id, "name": l.name, "exts": l.exts, "files": l.files, "lineComment": l.syntax.line.first(), "blockComment": l.syntax.block.first().map(|(a, b)| [a, b]) })
}

impl Engine {
    pub fn new() -> Self {
        Engine::default()
    }

    pub fn call(&mut self, method: &str, args: &Value) -> Result<Value, String> {
        self.call_with(method, args, &mut |_, _| true)
    }

    pub fn call_with(&mut self, method: &str, a: &Value, progress: &mut Progress) -> Result<Value, String> {
        let limit = |d: u64| n(a, "limit", d).clamp(1, 1_000_000) as usize;
        Ok(match method {
            "version" => json!({ "core": env!("CARGO_PKG_VERSION") }),
            "languages" => Value::Array(lang::LANGUAGES.iter().map(lang_json).collect()),
            "kinds" => json!(symbols::KINDS),
            "detectLanguage" => {
                let text = s(a, "text");
                let l = lang::detect(s(a, "path"), text.lines().next().unwrap_or(""));
                lang_json(l)
            }
            "parse" => {
                let text = s(a, "text");
                let l = opt(a, "lang").and_then(lang::by_id).unwrap_or_else(|| lang::detect(s(a, "path"), text.lines().next().unwrap_or("")));
                json!({ "lang": l.id, "symbols": symbols::parse(text, l) })
            }
            // ── the project index
            "indexFile" => {
                let f = self.index.add(s(a, "path"), s(a, "text").to_string(), opt(a, "lang"), n(a, "stamp", 0));
                json!({ "path": f.path, "lang": f.lang.id, "symbols": f.symbols.len() })
            }
            "indexFiles" => {
                let files = a.get("files").and_then(Value::as_array).cloned().unwrap_or_default();
                let total = files.len() as u64;
                let mut count = 0;
                for (i, f) in files.iter().enumerate() {
                    if !progress(i as u64, total) {
                        return Err("cancelled".into());
                    }
                    let e = self.index.add(s(f, "path"), s(f, "text").to_string(), opt(f, "lang"), n(f, "stamp", 0));
                    count += e.symbols.len();
                }
                progress(total, total);
                json!({ "files": files.len(), "symbols": count })
            }
            "indexRemove" => json!(self.index.remove(s(a, "path"))),
            "indexRename" => {
                let from = norm(s(a, "from"));
                match self.index.files.get(&from).map(|f| (f.text.clone(), f.stamp)) {
                    Some((text, stamp)) => {
                        self.index.remove(&from);
                        self.index.add(s(a, "to"), text, None, stamp);
                        json!(true)
                    }
                    None => json!(false),
                }
            }
            "indexClear" => {
                self.index.clear();
                json!(true)
            }
            "indexStats" => self.index.stats(),
            "symbolNames" => Value::Object(self.index.symbol_names(limit(300000))),
            "indexHas" => json!(self.index.files.get(&norm(s(a, "path"))).map(|f| f.stamp)),
            "projectFiles" => Value::Array(self.index.file_list()),
            "outline" => {
                let p = norm(s(a, "path"));
                match self.index.files.get(&p) {
                    Some(f) => json!({ "lang": f.lang.id, "symbols": f.symbols }),
                    None => json!({ "lang": null, "symbols": [] }),
                }
            }
            "symbolSearch" => {
                let kinds: Vec<String> = a.get("kinds").and_then(Value::as_array).map(|v| v.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
                self.index.search(s(a, "query"), &kinds, limit(300), opt(a, "path"))
            }
            "definitions" => Value::Array(self.index.definitions(s(a, "name"), opt(a, "path"))),
            "references" => {
                let (items, total) = self.index.references(s(a, "name"), limit(5000));
                json!({ "items": items, "total": total })
            }
            "callers" => Value::Array(self.index.callers(s(a, "name"), limit(500))),
            "callees" => Value::Array(self.index.callees(s(a, "name"), opt(a, "path"), limit(500))),
            "callTree" => self.index.call_tree(s(a, "name"), b(a, "up"), n(a, "depth", 3) as usize),
            "hierarchy" => self.index.hierarchy(s(a, "name")),
            "complete" => Value::Array(self.index.complete(s(a, "prefix"), limit(60))),
            "snippet" => self.index.snippet(s(a, "path"), n(a, "line", 1) as u32, n(a, "endLine", 0) as u32, n(a, "max", 60) as u32),
            // Smart rename: the text of an indexed file with every code occurrence of `name` replaced.
            "renameText" => {
                let p = norm(s(a, "path"));
                let f = self.index.files.get(&p).ok_or_else(|| format!("not in the project: {p}"))?;
                let (name, to) = (s(a, "name"), s(a, "newName"));
                let lx = crate::lexer::lex(&f.text, f.lang);
                let mut out = String::with_capacity(f.text.len());
                let mut last = 0;
                let mut count = 0;
                for t in lx.toks.iter().filter(|t| t.kind == crate::lexer::Kind::Ident && lx.text(t) == name) {
                    out.push_str(&f.text[last..t.start as usize]);
                    out.push_str(to);
                    last = t.end as usize;
                    count += 1;
                }
                out.push_str(&f.text[last..]);
                json!({ "text": out, "count": count })
            }
            // Find in files over the indexed texts (the browser has no file system to walk).
            "searchIndex" => {
                let pat = Pattern::from_json(a.get("pattern").unwrap_or(&Value::Null));
                let re = pat.compile()?;
                let filter = Filter::new(s(a, "include"), s(a, "exclude"));
                let limit = limit(20000);
                let total = self.index.files.len() as u64;
                let mut files = Vec::new();
                let mut count = 0;
                let mut shown = 0;
                for (i, f) in self.index.files.values().enumerate() {
                    if i % 32 == 0 && !progress(i as u64, total) {
                        return Err("cancelled".into());
                    }
                    let name = f.path.rsplit('/').next().unwrap_or(&f.path);
                    if !filter.file(name) || f.path.split('/').any(|seg| !filter.folder(seg)) {
                        continue;
                    }
                    let (m, c) = find_all(&f.text, &re, limit.saturating_sub(shown));
                    if c > 0 {
                        shown += m.len();
                        count += c;
                        files.push(json!({ "path": f.path, "count": c, "matches": m.iter().map(match_json).collect::<Vec<_>>() }));
                    }
                }
                json!({ "files": files, "count": count, "fileCount": total })
            }
            // ── text
            "searchText" => {
                let pat = Pattern::from_json(a.get("pattern").unwrap_or(&Value::Null));
                let re = pat.compile()?;
                let (m, count) = find_all(s(a, "text"), &re, limit(100000));
                json!({ "matches": m.iter().map(match_json).collect::<Vec<_>>(), "count": count })
            }
            "replaceText" => {
                let pat = Pattern::from_json(a.get("pattern").unwrap_or(&Value::Null));
                let re = pat.compile()?;
                let max = a.get("limit").and_then(Value::as_u64).map(|x| x as usize);
                let (text, count) = replace_all(s(a, "text"), &re, s(a, "replacement"), pat.regex, max);
                json!({ "text": text, "count": count })
            }
            "checkRegex" => match (Pattern { value: s(a, "value").to_string(), regex: true, ..Default::default() }).compile() {
                Ok(_) => json!({ "ok": true }),
                Err(e) => json!({ "ok": false, "error": e }),
            },
            "textOps" => json!(textops::OPS),
            "textOp" => json!({ "text": textops::apply(s(a, "op"), s(a, "text"), a.get("options").unwrap_or(&Value::Null))? }),
            "textStats" => textops::stats(s(a, "text")),
            "formatJson" => json!({ "text": format::json(s(a, "text"), n(a, "indent", 2) as usize, b(a, "minify"), b(a, "sortKeys"))? }),
            "formatXml" => json!({ "text": format::xml(s(a, "text"), n(a, "indent", 2) as usize, b(a, "minify"))? }),
            "reindent" => {
                let l = opt(a, "lang").and_then(lang::by_id).unwrap_or(lang::by_id("c").unwrap());
                let unit = if b(a, "useTabs") { "\t".to_string() } else { " ".repeat(n(a, "indent", 4).clamp(1, 8) as usize) };
                json!({ "text": format::reindent(s(a, "text"), &unit, l) })
            }
            "diff" => diff::diff(s(a, "a"), s(a, "b"), b(a, "ignoreCase"), b(a, "ignoreSpace"), n(a, "context", 3) as usize),
            "hash" => {
                let which: Vec<String> = a.get("algorithms").and_then(Value::as_array).map(|v| v.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
                let bytes = match opt(a, "data") {
                    Some(d) => b64(d)?,
                    None => {
                        let enc = opt(a, "encoding").unwrap_or("utf-8");
                        encoding::encode(s(a, "text"), enc, b(a, "bom"))?.0
                    }
                };
                hash::hash(&bytes, &which)
            }
            // ── encodings
            "encodings" => Value::Array(encoding::ENCODINGS.iter().map(|(id, label)| json!({ "id": id, "label": label })).collect()),
            "decode" => {
                let bytes = b64(s(a, "data"))?;
                encoding::decode(&bytes, opt(a, "encoding").unwrap_or("auto"), opt(a, "fallback").unwrap_or("windows-1252"))?
            }
            "encode" => {
                let (bytes, lossy) = encoding::encode(s(a, "text"), opt(a, "encoding").unwrap_or("utf-8"), b(a, "bom"))?;
                json!({ "data": to_b64(&bytes), "lossy": lossy, "length": bytes.len() })
            }
            "unmappable" => json!(encoding::unmappable(s(a, "text"), s(a, "encoding"))),
            _ => return Err(format!("unknown method {method}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_round_trip() {
        let mut e = Engine::new();
        e.call("indexFile", &json!({ "path": "src/a.c", "text": "int helper(int x) { return x; }\nint main(void) { return helper(1); }\n" })).unwrap();
        e.call("indexFile", &json!({ "path": "src/b.c", "text": "int helper(int x);\nvoid other(void) { helper(2); }\n" })).unwrap();
        let defs = e.call("definitions", &json!({ "name": "helper" })).unwrap();
        assert_eq!(defs[0]["path"], "src/a.c");
        assert_eq!(defs[0]["kind"], "function");
        let refs = e.call("references", &json!({ "name": "helper" })).unwrap();
        assert_eq!(refs["total"], 4);
        let callers = e.call("callers", &json!({ "name": "helper" })).unwrap();
        let names: Vec<&str> = callers.as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
        assert_eq!(names, vec!["main", "other"]);
        let callees = e.call("callees", &json!({ "name": "main" })).unwrap();
        assert_eq!(callees[0]["name"], "helper");
        let found = e.call("symbolSearch", &json!({ "query": "hlp" })).unwrap();
        assert_eq!(found["items"][0]["name"], "helper");
        let r = e.call("renameText", &json!({ "path": "src/b.c", "name": "helper", "newName": "assist" })).unwrap();
        assert_eq!(r["count"], 2);
        assert!(r["text"].as_str().unwrap().contains("assist(2)"));
        let s = e.call("searchIndex", &json!({ "pattern": { "value": "return" }, "include": "*.c" })).unwrap();
        assert_eq!(s["count"], 2);
        let c = e.call("complete", &json!({ "prefix": "hel" })).unwrap();
        assert_eq!(c[0]["label"], "helper");
    }

    #[test]
    fn hierarchy_java() {
        let mut e = Engine::new();
        e.call("indexFile", &json!({ "path": "A.java", "text": "class Animal { void speak() {} }\nclass Dog extends Animal { void speak() { bark(); } void bark() {} }\nclass Puppy extends Dog {}\n" })).unwrap();
        let h = e.call("hierarchy", &json!({ "name": "Dog" })).unwrap();
        assert_eq!(h["bases"][0]["name"], "Animal");
        assert_eq!(h["derived"][0]["name"], "Puppy");
        assert_eq!(h["members"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn text_methods() {
        let mut e = Engine::new();
        let r = e.call("replaceText", &json!({ "text": "a1 b2", "pattern": { "value": "(\\w)(\\d)", "regex": true }, "replacement": "$2$1" })).unwrap();
        assert_eq!(r["text"], "1a 2b");
        let enc = e.call("encode", &json!({ "text": "한글", "encoding": "euc-kr" })).unwrap();
        let dec = e.call("decode", &json!({ "data": enc["data"], "encoding": "auto", "fallback": "euc-kr" })).unwrap();
        assert_eq!(dec["text"], "한글");
        assert!(e.call("nope", &json!({})).is_err());
    }
}
