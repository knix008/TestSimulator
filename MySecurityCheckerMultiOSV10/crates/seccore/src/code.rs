//! The file a finding is about: read with the place in it, and written back when the user edited it.
//! Only files inside the folder that was checked. Saving touches nothing but the changed lines: the
//! others keep their very bytes, with their line endings and the file's encoding.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::Finding;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const LARGEST: u64 = 8 << 20;
const BOM: &[u8] = b"\xef\xbb\xbf";

fn hash(b: &[u8]) -> String {
    Sha256::digest(b).iter().map(|b| format!("{b:02x}")).collect()
}
/// "src/a.py:14" is a file and a line; a file alone has none.
fn split(location: &str) -> (&str, usize) {
    match location.rsplit_once(':') {
        Some((f, n)) if !f.is_empty() && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => (f, n.parse().unwrap_or(0)),
        _ => (location, 0),
    }
}
/// The file and line a finding names, if it is one of the checked folder.
fn named(f: &Finding) -> Option<(String, usize)> {
    let (file, line) = split(&f.location);
    let own = f.params.get("file").map(String::as_str).unwrap_or(file);
    // The history of a repository is not a file, and what one address sent another is not a line.
    if own.starts_with("git:") || own.is_empty() || crate::scan::capture::is_capture(own) { return None }
    let line = f.params.get("line").and_then(|l| l.parse().ok()).unwrap_or(line);
    Some((own.replace('\\', "/"), line))
}
fn inside(root: &str, file: &str) -> Result<PathBuf> {
    let rel = Path::new(file);
    if rel.components().any(|c| !matches!(c, std::path::Component::Normal(_) | std::path::Component::CurDir)) { return err("code-none", file) }
    let root = std::fs::canonicalize(root).map_err(|_| Error::new("no-file", root))?;
    let at = std::fs::canonicalize(root.join(rel)).map_err(|_| Error::new("no-file", file))?;
    // A link inside the folder may lead out of it.
    if !at.starts_with(&root) || !at.is_file() { return err("code-none", file) }
    Ok(at)
}

struct Text {
    text: String,
    bom: bool,
    korean: bool,
    crlf: bool,
}
fn decode(b: &[u8]) -> Result<Text> {
    let bom = b.starts_with(BOM);
    let b = if bom { &b[BOM.len()..] } else { b };
    if b.contains(&0) { return err("code-binary", "") }
    let (text, korean) = match std::str::from_utf8(b) {
        Ok(t) => (t.to_string(), false),
        Err(_) => match encoding_rs::EUC_KR.decode_without_bom_handling_and_without_replacement(b) { Some(t) => (t.into_owned(), true), None => return err("code-binary", "") },
    };
    let (all, crlf) = (text.matches('\n').count(), text.matches("\r\n").count());
    Ok(Text { text: text.replace("\r\n", "\n"), bom, korean, crlf: if all == 0 { cfg!(windows) } else { crlf * 2 > all } })
}
/// The file's new bytes: lines that did not change stay as they are, the others are written in its encoding.
fn encode(old: &[u8], new: &str) -> Result<Vec<u8>> {
    let was = decode(old)?;
    let ending: &[u8] = if was.crlf { b"\r\n" } else { b"\n" };
    let start = if was.bom { BOM.len() } else { 0 };
    let kept: Vec<&[u8]> = old[start..].split_inclusive(|b| *b == b'\n').collect();
    let before: Vec<&str> = was.text.split('\n').collect();
    let after: Vec<&str> = new.split('\n').collect();
    let most = before.len().min(after.len());
    let first = (0..most).take_while(|i| before[*i] == after[*i]).count();
    let last = (0..most - first).take_while(|i| before[before.len() - 1 - i] == after[after.len() - 1 - i]).count();
    let mut out = old[..start].to_vec();
    for (i, line) in after.iter().enumerate() {
        let same = if i < first { Some(i) } else if i >= after.len() - last { Some(i + before.len() - after.len()) } else { None };
        let more = i + 1 < after.len();
        match same.and_then(|i| kept.get(i)).filter(|k| k.ends_with(b"\n") == more) {
            Some(k) => out.extend_from_slice(k),
            None => {
                if was.korean {
                    let (b, _, lost) = encoding_rs::EUC_KR.encode(line);
                    if lost { return err("code-encoding", i + 1) }
                    out.extend_from_slice(&b);
                } else { out.extend_from_slice(line.as_bytes()) }
                if more { out.extend_from_slice(ending) }
            }
        }
    }
    Ok(out)
}

fn part_of_name(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '@' | '/')
}
fn plain(t: &str) -> String {
    t.to_lowercase().replace('_', "-")
}
/// Where a library is named: best where its version stands beside or just below it.
fn library(lines: &[String], name: &str, version: &str) -> Option<usize> {
    let name = plain(name.rsplit(':').next().unwrap_or(name));
    if name.is_empty() { return None }
    let whole = |l: &str| l.match_indices(&name).any(|(i, _)| {
        let before = &l[..i];
        (before.ends_with("node-modules/") || !before.chars().next_back().is_some_and(part_of_name)) && !l[i + name.len()..].chars().next().is_some_and(part_of_name)
    });
    let version = plain(version);
    let mut first = None;
    for (i, _) in lines.iter().enumerate().filter(|(_, l)| whole(l)) {
        first = first.or(Some(i));
        if !version.is_empty() && lines[i..lines.len().min(i + 4)].iter().any(|l| l.contains(&version)) { return Some(i) }
    }
    first
}
/// The line a finding means in the text as it is now (from 1; 0: none). The file may have changed since the
/// check, so the line that was seen counts for more than its number.
fn place(lines: &[&str], low: &[String], line: usize, evidence: &str, name: &str, version: &str) -> usize {
    let seen = evidence.lines().next().unwrap_or("").trim();
    if line > 0 {
        if seen.chars().count() >= 6 {
            let near = lines.iter().enumerate().filter(|(_, l)| l.contains(seen)).map(|(i, _)| i + 1).min_by_key(|n| n.abs_diff(line));
            if let Some(n) = near { return n }
        }
        return line.min(lines.len());
    }
    library(low, name, version).map_or(0, |i| i + 1)
}

/// What the call is about: the scan's folder and the file (with a line, when it names one).
fn wanted(e: &Engine, a: &Value) -> Result<(Value, Vec<Finding>, String, usize, i64)> {
    let id = a["finding"].as_i64().unwrap_or(0);
    let s = e.store();
    let scan = s.scan(a["scan"].as_i64().ok_or_else(|| Error::new("data", "scan"))?)?;
    if scan["kind"] != "source" { return err("code-none", "") }
    let list = s.findings(scan["id"].as_i64().unwrap_or(0))?;
    let (file, line) = if id != 0 {
        list.iter().find(|f| f.id == id).and_then(named).ok_or_else(|| Error::new("code-none", ""))?
    } else {
        let (f, l) = split(a["file"].as_str().unwrap_or(""));
        (f.replace('\\', "/"), l)
    };
    Ok((scan, list, file, line, id))
}

pub fn read(e: &Engine, a: &Value, en: bool) -> Result<Value> {
    let (scan, list, file, mut line, id) = wanted(e, a)?;
    let at = inside(scan["address"].as_str().unwrap_or(""), &file)?;
    if at.metadata()?.len() > LARGEST { return err("code-large", &file) }
    let bytes = std::fs::read(&at)?;
    let t = decode(&bytes)?;
    let lines: Vec<&str> = t.text.split('\n').collect();
    let low: Vec<String> = lines.iter().map(|l| plain(l)).collect();
    // Dozens of findings can be about one library.
    let mut known: HashMap<(usize, String, String, String), usize> = HashMap::new();
    let mut marks = Vec::new();
    for f in &list {
        let Some((_, at)) = named(f).filter(|(own, _)| *own == file) else { continue };
        let p = |k: &str| f.params.get(k).cloned().unwrap_or_default();
        let key = (at, f.evidence.clone(), p("name"), p("version"));
        let n = *known.entry(key).or_insert_with_key(|k| place(&lines, &low, k.0, &k.1, &k.2, &k.3));
        if f.id == id { line = n }
        let w = crate::report::full(f, en);
        marks.push(json!({ "id": f.id, "line": n, "severity": f.severity, "title": w["title"], "detail": w["detail"], "fix": w["fix"], "status": f.status, "cwe": f.cwe }));
    }
    if id == 0 && line == 0 { line = library(&low, a["name"].as_str().unwrap_or(""), a["version"].as_str().unwrap_or("")).map_or(0, |i| i + 1) }
    marks.sort_by_key(|m| m["line"].as_u64());
    // A lone carriage return would be lost in the editor.
    let locked = t.text.contains('\r') || at.metadata()?.permissions().readonly();
    Ok(json!({ "path": shown(&at), "file": file, "scan": scan["id"], "target": scan["targetId"], "name": scan["name"], "line": line, "text": t.text, "hash": hash(&bytes), "encoding": if t.korean { "EUC-KR" } else if t.bom { "UTF-8 BOM" } else { "UTF-8" }, "crlf": t.crlf, "readOnly": locked, "marks": marks }))
}
fn shown(p: &Path) -> String {
    let t = p.to_string_lossy();
    // Windows' long form of a path: \\?\C:\… and \\?\UNC\server\…
    match t.strip_prefix(r"\\?\") { Some(r) => r.strip_prefix(r"UNC\").map(|u| format!(r"\\{u}")).unwrap_or_else(|| r.to_string()), None => t.into_owned() }
}

/// Writes the edited text. `hash` is that of the file as it was read: somebody else's change in the
/// meantime is not overwritten unless `force` says so.
pub fn save(e: &Engine, a: &Value) -> Result<Value> {
    let (scan, _, file, ..) = wanted(e, a)?;
    let at = inside(scan["address"].as_str().unwrap_or(""), &file)?;
    // The window may be left over from another project, where this number is another scan.
    if a["path"].as_str() != Some(shown(&at).as_str()) { return err("code-other", &file) }
    let new = a["text"].as_str().ok_or_else(|| Error::new("data", "text"))?.replace("\r\n", "\n");
    if new.len() as u64 > LARGEST || new.contains('\0') { return err("data", "text") }
    let old = std::fs::read(&at)?;
    if a["force"] != true && a["hash"].as_str() != Some(hash(&old).as_str()) { return err("code-changed", &file) }
    let bytes = encode(&old, &new)?;
    if bytes != old {
        // Written in place, so that its rights and links stay; put back when that fails halfway.
        if let Err(x) = std::fs::write(&at, &bytes) { if std::fs::read(&at).is_ok_and(|now| now != old) { let _ = std::fs::write(&at, &old); } return Err(x.into()) }
    }
    Ok(json!({ "hash": hash(&bytes) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_changed_lines_are_written_anew() {
        // Mixed endings stay mixed; a new line takes the usual one.
        assert_eq!(encode(b"a\r\nb\nc\r\nd\r\n", "a\nb\nX\nY\nd\n").unwrap(), b"a\r\nb\nX\r\nY\r\nd\r\n");
        assert_eq!(encode(b"\xef\xbb\xbfa\nb", "a\nb\nc").unwrap(), b"\xef\xbb\xbfa\nb\nc");
        assert_eq!(encode(b"a\nb\n", "a").unwrap(), b"a");
        assert_eq!(encode(b"a\nb\n", "a\nb\n").unwrap(), b"a\nb\n");
        assert_eq!(encode(b"a\na\na\n", "a\na\n").unwrap(), b"a\na\n");
        assert_eq!(encode(b"", "x\n").unwrap().first(), Some(&b'x'));
        // Korean in the old encoding stays in it; what it cannot hold is refused.
        let old = encoding_rs::EUC_KR.encode("이름 = 1\n끝\n").0.into_owned();
        assert_eq!(encode(&old, "이름 = 2\n끝\n").unwrap(), encoding_rs::EUC_KR.encode("이름 = 2\n끝\n").0.into_owned());
        assert_eq!(encode(&old, "이름 = 😀\n끝\n").unwrap_err().code, "code-encoding");
        assert_eq!(encode(b"a\0b", "a").unwrap_err().code, "code-binary");
    }

    #[test]
    fn the_place_is_found_again() {
        let t = "import os\nx = 1\nos.system(cmd)\n\"node_modules/lodash\": {\n  \"version\": \"4.17.15\"\nlodash-es 1\nPy_YAML==5.3";
        let lines: Vec<&str> = t.split('\n').collect();
        let low: Vec<String> = lines.iter().map(|l| plain(l)).collect();
        let at = |line, seen, name, version| place(&lines, &low, line, seen, name, version);
        assert_eq!(at(1, "os.system(cmd)", "", ""), 3);
        assert_eq!(at(2, "gone from here", "", ""), 2);
        assert_eq!(at(99, "", "", ""), 7);
        assert_eq!((at(0, "", "lodash", "4.17.15"), at(0, "", "py-yaml", "5.3"), at(0, "", "none", "")), (4, 7, 0));
        assert_eq!((split("src/a.py:14"), split("C:/a.py"), split("a.py")), (("src/a.py", 14), ("C:/a.py", 0), ("a.py", 0)));
    }

    #[test]
    fn a_finding_opens_its_file_and_the_edit_is_saved() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("app");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(dir.path().join("outside.txt"), "secret").unwrap();
        std::fs::write(root.join("src/run.py"), "import os\r\nfrom flask import request\r\n\r\nos.system(\"ping \" + request.args.get(\"h\"))\r\n").unwrap();
        let e = Engine::open(&dir.path().join("data"), false, false).unwrap();
        e.change_settings(&json!({ "lookup": "off" })).unwrap();
        let id = crate::scan::run_now(&e, crate::model::Target { kind: "source".into(), address: root.to_string_lossy().into_owned(), authorized: true, options: json!({}), ..Default::default() }).unwrap();
        let f = e.store().findings(id).unwrap().into_iter().find(|f| f.location.starts_with("src/run.py:")).expect("a finding in the file");
        let doc = read(&e, &json!({ "scan": id, "finding": f.id }), true).unwrap();
        assert_eq!((doc["line"].as_u64(), doc["crlf"].as_bool(), doc["readOnly"].as_bool()), (Some(4), Some(true), Some(false)));
        assert!(doc["marks"].as_array().unwrap().iter().any(|m| m["id"] == f.id && m["line"] == 4 && m["title"] != ""));
        let text = doc["text"].as_str().unwrap().replace("import os\n", "import os\nimport shlex\n");
        let call = |more: Value| { let mut a = json!({ "scan": id, "finding": f.id, "path": doc["path"], "hash": doc["hash"], "text": text }); a.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); save(&e, &a) };
        assert_eq!(call(json!({ "path": "elsewhere" })).unwrap_err().code, "code-other");
        assert_eq!(call(json!({ "hash": "old" })).unwrap_err().code, "code-changed");
        let saved = call(json!({})).unwrap();
        let now = std::fs::read(root.join("src/run.py")).unwrap();
        assert!(now.starts_with(b"import os\r\nimport shlex\r\nfrom") && saved["hash"] == hash(&now));
        // The line moved down with the edit.
        assert_eq!(read(&e, &json!({ "scan": id, "finding": f.id }), true).unwrap()["line"], 5);
        // Nothing outside the checked folder.
        for file in ["../outside.txt", "src/../../outside.txt", &dir.path().join("outside.txt").to_string_lossy(), "", "src"] {
            assert_eq!(read(&e, &json!({ "scan": id, "file": file }), true).unwrap_err().code, "code-none", "{file}");
        }
        assert_eq!(read(&e, &json!({ "scan": id, "file": "gone.py" }), true).unwrap_err().code, "no-file");
    }
}
