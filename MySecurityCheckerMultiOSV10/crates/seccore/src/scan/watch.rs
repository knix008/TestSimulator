//! The files of a folder compared with how they were (a remembered state or a list of checksums), and
//! with a list of known bad files and addresses. Everything stays on this computer.
use super::{source, Job};
use crate::error::Result;
use crate::model::{Finding, Target};
use base64::Engine as _;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// More files than this are not remembered.
const MOST: usize = 300_000;
/// More findings than this help nobody.
const SHOWN: usize = 2000;

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}
/// SHA-256 and, when asked for, SHA-1 and MD5 (older lists use them).
pub fn hashes(path: &Path, all: bool) -> std::io::Result<Vec<String>> {
    let mut f = std::fs::File::open(path)?;
    let (mut a, mut b, mut c) = (Sha256::new(), sha1::Sha1::new(), md5::Md5::new());
    let mut buffer = vec![0u8; 128 << 10];
    loop {
        let n = f.read(&mut buffer)?;
        if n == 0 { break }
        a.update(&buffer[..n]);
        if all { b.update(&buffer[..n]); c.update(&buffer[..n]) }
    }
    let mut out = vec![hex(&a.finalize())];
    if all { out.push(hex(&b.finalize())); out.push(hex(&c.finalize())) }
    Ok(out)
}

/// Every file, also those the other checks leave out (dependencies, build output): only the version
/// control's own folder changes all the time.
fn walk(root: &Path, from: &Path, own: &[String]) -> ignore::Walk {
    let (base, own) = (root.to_path_buf(), own.to_vec());
    let mut walk = ignore::WalkBuilder::new(from);
    walk.standard_filters(false).follow_links(false).filter_entry(move |e| {
        let git = e.depth() > 0 && matches!(e.file_name().to_string_lossy().as_ref(), ".git" | ".svn" | ".hg");
        !git && !source::left_out(&own, &source::relative(&base, e.path()))
    });
    walk.build()
}
fn files(job: &Job, root: &Path, own: &[String]) -> Result<Vec<(String, PathBuf)>> {
    let mut out = vec![];
    for e in walk(root, root, own).flatten() {
        job.check()?;
        if e.file_type().is_some_and(|t| t.is_file()) { out.push((source::relative(root, e.path()), e.into_path())) }
        if out.len() > MOST { break }
    }
    out.sort();
    Ok(out)
}

pub type State = BTreeMap<String, String>;
#[derive(Debug, PartialEq, Default)]
pub struct Difference { pub changed: Vec<String>, pub added: Vec<String>, pub removed: Vec<String> }
pub fn compare(old: &State, new: &State) -> Difference {
    Difference {
        changed: new.iter().filter(|(k, v)| old.get(*k).is_some_and(|o| o != *v)).map(|x| x.0.clone()).collect(),
        added: new.keys().filter(|k| !old.contains_key(*k)).cloned().collect(),
        removed: old.keys().filter(|k| !new.contains_key(*k)).cloned().collect(),
    }
}
/// `<hash>  <name>`, `<hash> *<name>` or `SHA256 (<name>) = <hash>`: SHA-256, SHA-1 or MD5.
pub fn checksums(text: &str) -> State {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| Regex::new(r"^\s*(?:\\?([0-9a-fA-F]{64}|[0-9a-fA-F]{40}|[0-9a-fA-F]{32})\s+\*?(.+?)|\w[\w-]*\s*\((.+)\)\s*=\s*([0-9a-fA-F]{32,64}))\s*$").unwrap());
    text.lines().filter_map(|l| r.captures(l)).map(|c| {
        let (h, n) = if let Some(h) = c.get(1) { (h.as_str(), &c[2]) } else { (&c[4], &c[3]) };
        (n.replace('\\', "/").trim_start_matches("./").to_string(), h.to_lowercase())
    }).collect()
}

fn pack(address: &str, s: &State) -> String {
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    let _ = z.write_all(json!({ "address": address, "files": s }).to_string().as_bytes());
    base64::engine::general_purpose::STANDARD.encode(z.finish().unwrap_or_default())
}
fn unpack(text: &str, address: &str) -> Option<State> {
    let b = base64::engine::general_purpose::STANDARD.decode(text).ok()?;
    let mut v: Value = serde_json::from_reader(flate2::read::ZlibDecoder::new(&b[..])).ok()?;
    // Another folder: nothing to compare with.
    (v["address"] == address).then(|| serde_json::from_value(v["files"].take()).ok()).flatten()
}
fn keys(target: i64) -> (String, String) {
    (format!("files:{target}"), format!("filesnow:{target}"))
}
/// What the last check saw becomes what the next one compares with. False when there was no check yet.
pub fn accept(s: &crate::store::Store, target: i64) -> Result<bool> {
    let (old, now) = keys(target);
    let Some(v) = s.meta(&now) else { return Ok(false) };
    s.set_meta(&old, &v)?;
    s.touch();
    Ok(true)
}
pub fn forget(s: &crate::store::Store, target: i64) -> Result<()> {
    let (old, now) = keys(target);
    s.db.execute("DELETE FROM meta WHERE key IN (?1, ?2)", [old, now])?;
    Ok(())
}

/// The state a target's files are compared with, for looks between two checks.
pub struct Known { files: State, own: Vec<String>, base: String, list: Option<PathBuf> }
fn sums_at(t: &Target) -> Option<PathBuf> {
    Some(t.text("sums").trim()).filter(|s| !s.is_empty()).map(|s| Path::new(&t.address).join(s))
}
/// Changes whenever the known state does.
pub fn mark(s: &crate::store::Store, t: &Target) -> String {
    match sums_at(t) {
        Some(p) => std::fs::metadata(p).map(|m| format!("{} {:?}", m.len(), m.modified().ok())).unwrap_or_default(),
        None => s.db.query_row("SELECT length(value) || substr(value, -60) FROM meta WHERE key=?1", [keys(t.id).0], |r| r.get(0)).unwrap_or_default(),
    }
}
/// None before the first check, or when the list of checksums cannot be read.
pub fn known(s: &crate::store::Store, t: &Target) -> Option<Known> {
    let own = t.text("exclude").split([',', '\n']).map(|s| s.trim().replace('\\', "/")).filter(|s| !s.is_empty()).collect();
    let root = Path::new(&t.address);
    if let Some(at) = sums_at(t) {
        let base = source::relative(root, at.parent().unwrap_or(root));
        let base = if base.is_empty() || Path::new(&base).is_absolute() { String::new() } else { format!("{base}/") };
        let files = checksums(&String::from_utf8_lossy(&std::fs::read(&at).ok()?)).into_iter().map(|(n, h)| (format!("{base}{n}"), h)).collect();
        return Some(Known { files, own, base, list: Some(at) });
    }
    Some(Known { files: unpack(&s.meta(&keys(t.id).0)?, &t.address)?, own, base: String::new(), list: None })
}
impl Known {
    fn one(&self, rel: String, path: &Path, now: &mut BTreeMap<String, &'static str>) {
        if !rel.starts_with(&self.base) || self.list.as_deref() == Some(path) { return }
        // One that cannot be read just now is being written: it will be told of again.
        let old = self.files.get(&rel);
        let Ok(h) = hashes(path, old.is_some_and(|o| o.len() != 64)) else { return };
        match old {
            Some(o) if h.contains(o) => { now.remove(&rel); }
            Some(_) => { now.insert(rel, "changed"); }
            None => { now.insert(rel, "added"); }
        }
    }
    /// Compares what lies at `path` (a file, a folder, or nothing any more) and corrects `now`.
    pub fn differences(&self, root: &Path, path: &Path, now: &mut BTreeMap<String, &'static str>) {
        // Some systems name a folder by its real path, whatever it was asked for by.
        let Some(rel) = path.strip_prefix(root).ok().map(Path::to_path_buf).or_else(|| path.strip_prefix(root.canonicalize().ok()?).ok().map(Path::to_path_buf)) else { return };
        let path = &root.join(&rel);
        let rel = rel.to_string_lossy().replace('\\', "/");
        let parts: Vec<&str> = rel.split('/').collect();
        if parts.iter().any(|p| matches!(*p, ".git" | ".svn" | ".hg")) || (1..=parts.len()).any(|n| source::left_out(&self.own, &parts[..n].join("/"))) { return }
        match std::fs::symlink_metadata(path) {
            Ok(m) if m.is_file() => return self.one(rel, path, now),
            Ok(m) if m.is_dir() => for e in walk(root, path, &self.own).flatten().filter(|e| e.file_type().is_some_and(|t| t.is_file())).take(MOST) { self.one(source::relative(root, e.path()), e.path(), now) },
            _ => {}
        }
        let below = |n: &str| rel.is_empty() || n == rel || n.strip_prefix(&rel).is_some_and(|r| r.starts_with('/'));
        let here = |n: &str| root.join(n).is_file();
        now.retain(|n, _| !below(n) || self.files.contains_key(n) || here(n));
        for n in self.files.keys().filter(|n| below(n) && !source::left_out(&self.own, n) && !here(n)) { now.insert(n.clone(), "removed"); }
    }
}

/// Known bad things: hashes of files, names and addresses on the network.
#[derive(Debug, Default)]
pub struct Bad { pub hashes: HashSet<String>, pub names: HashSet<String>, pub addresses: HashSet<String> }
impl Bad {
    pub fn is_empty(&self) -> bool {
        self.hashes.is_empty() && self.names.is_empty() && self.addresses.is_empty()
    }
    /// The entry that matches a name (also a name below it) or an address.
    pub fn place(&self, text: &str) -> Option<&str> {
        let t = text.to_lowercase();
        if let Ok(ip) = t.parse::<std::net::IpAddr>() { return self.addresses.get(&ip.to_string()).map(String::as_str) }
        let mut rest = t.trim_end_matches('.');
        loop {
            if let Some(n) = self.names.get(rest) { return Some(n) }
            rest = rest.split_once('.').filter(|p| p.1.contains('.'))?.1;
        }
    }
    fn add(&mut self, word: &str) -> bool {
        static NAME: OnceLock<Regex> = OnceLock::new();
        let w = word.trim_matches(|c: char| c.is_whitespace() || "\"'`<>()".contains(c)).to_lowercase();
        let w = w.replace("[.]", ".").replace("(.)", ".").replace("{.}", ".").replace("[dot]", ".").replace("(dot)", ".").replace("[:]", ":").replace("hxxp", "http");
        if matches!(w.len(), 32 | 40 | 64) && w.bytes().all(|b| b.is_ascii_hexdigit()) { self.hashes.insert(w); return true }
        let host = match w.split_once("://") { Some((_, r)) => r.split(['/', '?', '#']).next().unwrap_or(""), None => w.as_str() };
        let ip = host.parse::<std::net::IpAddr>().ok().or_else(|| host.parse::<std::net::SocketAddr>().ok().map(|a| a.ip()));
        if let Some(ip) = ip {
            // A hosts file sends bad names to 0.0.0.0 or 127.0.0.1: those are not what is meant.
            if ip.is_loopback() || ip.is_unspecified() { return false }
            self.addresses.insert(ip.to_string());
            return true;
        }
        let host = host.split(':').next().unwrap_or("");
        let name = NAME.get_or_init(|| Regex::new(r"^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]+$").unwrap());
        let file = ["exe", "dll", "js", "ps1", "bat", "vbs", "doc", "docx", "xls", "xlsx", "pdf", "txt", "bin", "scr", "lnk", "csv", "json"];
        if !name.is_match(host) || (!w.contains("://") && host.rsplit('.').next().is_some_and(|e| file.contains(&e))) { return false }
        self.names.insert(host.into());
        true
    }
}
/// A list of indicators: one a line, CSV (the column named indicator, value or ioc, else the first
/// that is one), a hosts file, or JSON with STIX patterns or "value" fields.
pub fn indicators(text: &str) -> Bad {
    let mut bad = Bad::default();
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        fn deep(v: &Value, bad: &mut Bad) {
            match v {
                Value::Array(l) => l.iter().for_each(|x| deep(x, bad)),
                Value::Object(o) => for (k, x) in o {
                    match x.as_str() {
                        Some(p) if k == "pattern" => p.split('\'').for_each(|w| { bad.add(w); }),
                        Some(p) if ["value", "indicator", "ioc"].contains(&k.as_str()) => { bad.add(p); }
                        _ => deep(x, bad),
                    }
                },
                _ => {}
            }
        }
        deep(&v, &mut bad);
        return bad;
    }
    let mut column = None;
    for l in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with(['#', ';', '!'])) {
        let cells: Vec<&str> = if l.contains([',', '\t']) { l.split([',', '\t']).collect() } else { l.split([' ', ';', '|']).collect() };
        if column.is_none() && cells.len() > 1 {
            if let Some(n) = cells.iter().position(|c| ["indicator", "value", "ioc", "ioc_value"].contains(&c.trim_matches(|c: char| c == '"' || c.is_whitespace()).to_lowercase().as_str())) { column = Some(n); continue }
        }
        match column { Some(n) => { cells.get(n).map(|c| bad.add(c)); } None => { let _ = cells.iter().any(|c| bad.add(c)); } }
    }
    bad
}
/// The list the target names: a path of its own, or one inside the folder.
fn given(job: &Job, root: &Path, option: &str) -> Option<(PathBuf, String)> {
    let name = job.target.text(option).trim();
    if name.is_empty() { return None }
    let at = root.join(name);
    match std::fs::read(&at) {
        Ok(b) => Some((at, String::from_utf8_lossy(&b).into_owned())),
        Err(_) => { job.note("no-list", name); None }
    }
}

/// What the target asks for; the bad addresses are also looked for in recorded traffic.
pub fn scan(job: &Job, root: &Path, own: &[String]) -> Result<Bad> {
    let watch = job.target.flag("watch", false);
    let list = given(job, root, "iocs");
    let bad = list.as_ref().map(|l| indicators(&l.1)).unwrap_or_default();
    if list.is_some() && bad.is_empty() { job.note("empty-list", job.target.text("iocs")) }
    if !watch && bad.is_empty() { return Ok(bad) }
    let sums = if watch { given(job, root, "sums") } else { None };
    let old = sums.as_ref().map(|s| checksums(&s.1));
    let all = files(job, root, own)?;
    if all.len() > MOST { job.note("watch-too-many", MOST); return Ok(bad) }
    let total = all.len();
    let older = old.as_ref().is_some_and(|o| o.values().any(|h| h.len() != 64)) || bad.hashes.iter().any(|h| h.len() != 64);
    let unread = Mutex::new(BTreeSet::new());
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(8);
    let lists: Vec<PathBuf> = [&list, &sums].into_iter().flatten().map(|l| l.0.clone()).collect();
    let seen = job.pool(cores, all, |n, (rel, path)| {
        if n % 50 == 0 { job.step("watch", n, total) }
        let Ok(h) = hashes(&path, older) else { unread.lock().unwrap_or_else(|p| p.into_inner()).insert(rel); return None };
        if let Some(b) = h.iter().find(|h| bad.hashes.contains(*h)) { job.add(Finding::of("file.known-bad", &rel).param("file", &rel).param("key", b).evidence(b)) }
        if !lists.contains(&path) { bad_places(job, &bad, &rel, &path) }
        Some((rel, h))
    });
    job.check()?;
    let unread = unread.into_inner().unwrap_or_default();
    if !unread.is_empty() { job.note("not-readable", unread.len()) }
    if !bad.hashes.is_empty() { job.looked("file.known-bad") }
    if !bad.names.is_empty() || !bad.addresses.is_empty() { job.looked("file.bad-address") }
    if !watch { return Ok(bad) }

    if let (Some(old), Some((at, _))) = (old, &sums) {
        // The list speaks of the folder it lies in.
        let base = source::relative(root, at.parent().unwrap_or(root));
        let base = if base.is_empty() || Path::new(&base).is_absolute() { String::new() } else { format!("{base}/") };
        let old: State = old.into_iter().map(|(n, h)| (format!("{base}{n}"), h)).filter(|(n, _)| !unread.contains(n) && !source::left_out(own, n)).collect();
        let new: State = seen.into_iter().filter(|(n, _)| n.starts_with(&base) && root.join(n) != *at).map(|(n, h)| { let k = old.get(&n).map_or(64, String::len); let h = h.iter().find(|h| h.len() == k).cloned().unwrap_or_default(); (n, h) }).collect();
        return tell(job, &old, &new).map(|_| bad);
    }
    if !job.target.text("sums").trim().is_empty() { return Ok(bad) }
    if job.target.id == 0 { job.note("watch-needs-target", ""); return Ok(bad) }
    let mut new: State = seen.into_iter().map(|(n, mut h)| (n, h.swap_remove(0))).collect();
    let (key, now) = keys(job.target.id);
    let old = { let s = job.engine.store(); s.meta(&key) }.and_then(|t| unpack(&t, &job.target.address));
    // A file that cannot be read now is not gone.
    if let Some(o) = &old { for n in &unread { if let Some(h) = o.get(n) { new.insert(n.clone(), h.clone()); } } }
    let packed = pack(&job.target.address, &new);
    {
        let s = job.engine.store();
        s.set_meta(&now, &packed)?;
        if old.is_none() { s.set_meta(&key, &packed)? }
    }
    match old {
        None => { ["file.changed", "file.added", "file.removed"].iter().for_each(|r| job.looked(r)); job.note("baseline-made", new.len()) }
        Some(old) => tell(job, &old.into_iter().filter(|(n, _)| !source::left_out(own, n)).collect(), &new)?,
    }
    Ok(bad)
}
fn tell(job: &Job, old: &State, new: &State) -> Result<()> {
    let d = compare(old, new);
    let mut n = 0;
    for (rule, list) in [("file.changed", d.changed), ("file.removed", d.removed), ("file.added", d.added)] {
        job.looked(rule);
        for f in list {
            n += 1;
            if n > SHOWN { continue }
            let show = |s: &State| s.get(&f).map(|h| h[..12.min(h.len())].to_string()).unwrap_or_else(|| "-".into());
            job.add(Finding::of(rule, &f).param("file", &f).evidence(format!("{} → {}", show(old), show(new))));
        }
    }
    if n > SHOWN { job.note("watch-more", n - SHOWN) }
    Ok(())
}
/// Names and addresses of the list written in a text file.
fn bad_places(job: &Job, bad: &Bad, rel: &str, path: &Path) {
    if bad.names.is_empty() && bad.addresses.is_empty() || std::fs::metadata(path).map_or(true, |m| m.len() > source::LARGEST) { return }
    let Ok(bytes) = std::fs::read(path) else { return };
    if bytes.iter().take(4096).any(|b| *b == 0) { return }
    let text = String::from_utf8_lossy(&bytes);
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| Regex::new(r"(?i)[a-z0-9_-]+(?:\.[a-z0-9_-]+)+").unwrap());
    let mut told = HashSet::new();
    for (n, l) in text.lines().enumerate() {
        for m in r.find_iter(l) {
            let Some(b) = bad.place(m.as_str()) else { continue };
            if told.insert(b) { job.add(Finding::of("file.bad-address", format!("{rel}:{}", n + 1)).param("file", rel).param("line", n + 1).param("key", b).param("name", b).evidence(source::hide(&crate::util::clip(l.trim(), 300)))) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_of_checksums() {
        let h = "a".repeat(64);
        let s = checksums(&format!("{h}  bin/a b.sh\n{h} *./x\nSHA256 (y.txt) = {h}\n{}  old\n# note\n", "B".repeat(32)));
        assert_eq!(s.keys().map(String::as_str).collect::<Vec<_>>(), ["bin/a b.sh", "old", "x", "y.txt"]);
        assert_eq!(s["old"], "b".repeat(32));
    }
    #[test]
    fn what_changed() {
        let s = |l: &[(&str, &str)]| l.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<State>();
        let d = compare(&s(&[("a", "1"), ("b", "1"), ("c", "1")]), &s(&[("a", "1"), ("b", "2"), ("d", "1")]));
        assert_eq!(d, Difference { changed: vec!["b".into()], added: vec!["d".into()], removed: vec!["c".into()] });
        let one = s(&[("a", "1")]);
        assert_eq!(unpack(&pack("x", &one), "x").unwrap(), one);
        assert!(unpack(&pack("x", &one), "y").is_none());
    }
    #[test]
    fn lists_of_bad_things() {
        let h = "c".repeat(64);
        let b = indicators(&format!("# list\nhxxps://evil[.]example/a.exe\n203.0.113[.]9\n{h}\ninvoice.exe\n0.0.0.0 ads.example\n2001:db8::0009\n"));
        assert!(b.hashes.contains(&h) && b.names.len() == 2 && b.addresses.len() == 2, "{b:?}");
        assert_eq!(b.place("cdn.EVIL.example"), Some("evil.example"));
        assert_eq!(b.place("2001:db8::9"), Some("2001:db8::9"));
        assert!(b.place("notevil.example").is_none() && b.place("example").is_none());
        let c = indicators("type,indicator,source\ndomain,bad.example,https://blog.example/post\n");
        assert_eq!(c.names.iter().collect::<Vec<_>>(), ["bad.example"]);
        let j = indicators(&format!(r#"{{"spec":"a.b","objects":[{{"pattern":"[file:hashes.'SHA-256' = '{h}']"}},{{"pattern":"[ipv4-addr:value = '198.51.100.7']"}}]}}"#));
        assert!(j.hashes.contains(&h) && j.addresses.contains("198.51.100.7") && j.names.is_empty(), "{j:?}");
    }
}
