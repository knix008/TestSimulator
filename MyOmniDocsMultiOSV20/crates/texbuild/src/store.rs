//! LaTeX packages: a catalogue of those of the TeX network, and a folder with the ones that are installed here.
//!
//! The built-in engine fetches the packages of its own collection by itself. A package installed here comes before
//! those, so it is the way to a newer one, one the collection does not have, or one of the user's own.
//!
//! `<home>/catalogue.json`, `<home>/<name>/…files…`, `<home>/<name>/.package.json`
use crate::{say, write_whole, R};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Mutex;
use std::time::Duration;

/// What the packages are about, in a line each.
const ABOUT: &str = "https://ctan.org/json/2.0/packages";
const NET: &str = "https://mirror.ctan.org/systems/texlive/tlnet";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Package {
    pub name: String,
    #[serde(default)] pub about: String,
    #[serde(default)] pub version: String,
    /// The number of its state on the network; a higher one is newer.
    #[serde(default)] pub revision: u64,
    /// Bytes to download.
    #[serde(default)] pub size: u64,
    #[serde(default)] pub sha512: String,
    #[serde(default)] pub licence: String,
    #[serde(default)] pub topics: String,
    #[serde(default)] pub needs: Vec<String>,
    /// Names of the .sty and .cls files.
    #[serde(default)] pub files: Vec<String>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Installed { pub name: String, pub version: String, pub revision: u64, pub about: String, pub files: Vec<String>, pub bytes: u64, /** "collection": the engine's own, fetched so that it works without a network; "network"; "own": a file of the user. */ #[serde(default)] pub source: String, /** Whether the built-in engine could use it; empty = not tried. */ #[serde(default)] pub trouble: String, #[serde(default)] pub tried: bool, pub when: u64 }

pub struct Store { home: PathBuf, net: String, list: Mutex<Option<std::sync::Arc<Vec<Package>>>> }

impl Store {
    pub fn new(home: &Path) -> Store { Store::from(home, &std::env::var("MYOMNIDOCS_PACKAGES_FROM").unwrap_or_else(|_| NET.into())) }
    /// With packages of another place than the TeX network.
    pub fn from(home: &Path, net: &str) -> Store { Store { home: home.into(), net: net.into(), list: Mutex::new(None) } }
    pub fn home(&self) -> &Path { &self.home }
    fn catalogue_file(&self) -> PathBuf { self.home.join("catalogue.json") }
    /// When the catalogue was fetched (seconds of the clock); 0 = never.
    pub fn catalogue_time(&self) -> u64 { std::fs::metadata(self.catalogue_file()).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs()) }
    pub fn catalogue(&self) -> std::sync::Arc<Vec<Package>> {
        let mut l = self.list.lock().unwrap_or_else(|e| e.into_inner());
        l.get_or_insert_with(|| std::sync::Arc::new(std::fs::read(self.catalogue_file()).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or_default())).clone()
    }
    /// Fetches the catalogue anew. → the number of packages.
    pub fn refresh(&self, stop: &AtomicBool, tell: &dyn Fn(u64, u64)) -> R<usize> {
        let d = fetch(&format!("{}/tlpkg/texlive.tlpdb.xz", self.net), 60 << 20, stop, tell)?;
        let mut t = vec![];
        lzma_rust2::XzReader::new(&d[..], true).take(200 << 20).read_to_end(&mut t).map_err(say)?;
        let mut v = read_catalogue(&String::from_utf8_lossy(&t));
        // The list of the network has no descriptions; without them it is still of use.
        if self.net == NET { if let Ok(d) = fetch(ABOUT, 10 << 20, stop, &|_, _| {}) { describe(&mut v, &d) } }
        if v.is_empty() { return Err("the catalogue is empty".into()) }
        std::fs::create_dir_all(&self.home).map_err(say)?;
        write_whole(&self.catalogue_file(), &serde_json::to_vec(&v).map_err(say)?)?;
        let n = v.len();
        *self.list.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::sync::Arc::new(v));
        Ok(n)
    }
    pub fn installed(&self) -> Vec<Installed> {
        let mut v: Vec<Installed> = std::fs::read_dir(&self.home).into_iter().flatten().flatten().filter_map(|e| serde_json::from_slice(&std::fs::read(e.path().join(".package.json")).ok()?).ok()).collect();
        v.sort_by_key(|p| p.name.to_lowercase());
        v
    }
    /// The folders an engine looks into. The built-in one leaves out what it cannot use: it would stand before the
    /// version of its own collection that does work.
    pub fn folders(&self, builtin: bool) -> Vec<PathBuf> { self.installed().iter().filter(|p| !p.files.is_empty() && (!builtin || p.trouble.is_empty())).map(|p| self.home.join(&p.name)).collect() }
    /// Best matches first: the name, its start, a part of it, the words about it.
    pub fn search(&self, q: &str, most: usize) -> (Vec<Package>, usize) {
        let q = q.trim().to_lowercase(); let c = self.catalogue();
        let words: Vec<&str> = q.split_whitespace().collect();
        let mut v: Vec<(u32, &Package)> = c.iter().filter_map(|p| {
            let n = p.name.to_lowercase();
            let s = if q.is_empty() { 5 } else if n == q { 0 } else if p.files.iter().any(|f| f.rsplit_once('.').is_some_and(|f| f.0.to_lowercase() == q)) { 1 } else if n.starts_with(&q) { 2 } else if n.contains(&q) { 3 } else { let all = format!("{n} {} {}", p.about.to_lowercase(), p.topics); if words.iter().all(|w| all.contains(w)) { 4 } else { return None } };
            Some((s, p))
        }).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.name.cmp(&b.1.name)));
        let n = v.len();
        (v.into_iter().take(most).map(|p| p.1.clone()).collect(), n)
    }
    /// The package a file such as "foo.sty" belongs to.
    pub fn owner(&self, file: &str) -> Option<Package> { let f = file.to_lowercase(); let c = self.catalogue(); c.iter().filter(|p| p.files.iter().any(|x| x.to_lowercase() == f)).min_by_key(|p| (format!("{}.sty", p.name) != f, p.name.len())).cloned() }

    pub fn install(&self, name: &str, stop: &AtomicBool, tell: &dyn Fn(u64, u64)) -> R<Installed> {
        let p = self.catalogue().iter().find(|p| p.name == name).cloned().ok_or_else(|| format!("not in the catalogue: {name}"))?;
        let d = fetch(&format!("{}/archive/{name}.tar.xz", self.net), 300 << 20, stop, tell)?;
        if !p.sha512.is_empty() && hex(&Sha512::digest(&d)) != p.sha512 { return Err("the download is not what the catalogue says (it may have changed: refresh the catalogue)".into()) }
        let mut files: Vec<(String, Vec<u8>)> = vec![]; let mut sum = 0u64;
        let mut tar = tar::Archive::new(lzma_rust2::XzReader::new(&d[..], true));
        for e in tar.entries().map_err(say)? {
            let mut e = e.map_err(say)?;
            if stop.load(Relaxed) { return Err("stopped".into()) }
            if !e.header().entry_type().is_file() { continue }
            let path = String::from_utf8_lossy(&e.path_bytes()).replace('\\', "/");
            if !wanted(&path) { continue }
            sum += e.size();
            if sum > 1 << 30 { return Err("the package is too large".into()) }
            let mut b = vec![]; e.read_to_end(&mut b).map_err(say)?;
            files.push((path, b));
        }
        if files.is_empty() { return Err("the package has no files for LaTeX".into()) }
        self.put(Installed { name: p.name.clone(), version: p.version.clone(), revision: p.revision, about: p.about.clone(), source: "network".into(), ..Installed::default() }, files)
    }
    /// A package from a file of the user: a .zip, or a single .sty, .cls, .bst …
    pub fn add(&self, file: &str, d: &[u8]) -> R<Installed> {
        let (stem, end) = file.rsplit_once('.').ok_or("what kind of file is this?")?;
        let end = end.to_lowercase();
        let files = if end == "zip" {
            let mut z = zip::ZipArchive::new(std::io::Cursor::new(d)).map_err(say)?;
            let mut v = vec![]; let mut sum = 0;
            for i in 0..z.len() { let mut f = z.by_index(i).map_err(say)?; let n = f.name().replace('\\', "/"); if f.is_file() && useful(&n) { sum += f.size(); if sum > 1 << 30 { return Err("the package is too large".into()) } let mut b = vec![]; f.by_ref().take(1 << 30).read_to_end(&mut b).map_err(say)?; v.push((n, b)) } }
            if v.is_empty() { return Err("there are no .sty, .cls or font files in it".into()) }
            v
        } else if useful(file) { vec![(file.to_string(), d.to_vec())] } else { return Err("only .zip, .sty, .cls, .bst, .def, .tex, .ttf and .otf files".into()) };
        let name: String = stem.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
        self.put(Installed { name: name.trim_matches('-').to_string(), source: "own".into(), ..Installed::default() }, files)
    }
    /// All files side by side in the folder of the package: the engine does not look deeper.
    fn put(&self, mut i: Installed, files: Vec<(String, Vec<u8>)>) -> R<Installed> {
        let to = self.folder(&i.name)?; let new = self.home.join(format!(".new-{}", i.name));
        let _ = std::fs::remove_dir_all(&new);
        std::fs::create_dir_all(&new).map_err(say)?;
        let mut files = files; files.sort_by_key(|f| rank(&f.0));
        for (path, d) in &files { let n = path.rsplit('/').next().unwrap_or(path); if i.files.iter().any(|f| f == n) || n.starts_with('.') { continue } std::fs::write(new.join(n), d).map_err(say)?; i.files.push(n.into()); i.bytes += d.len() as u64 }
        i.files.sort(); i.when = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        std::fs::write(new.join(".package.json"), serde_json::to_vec(&i).map_err(say)?).map_err(say)?;
        if to.exists() { std::fs::remove_dir_all(&to).map_err(say)? }
        std::fs::rename(&new, &to).map_err(say)?;
        Ok(i)
    }
    fn folder(&self, name: &str) -> R<PathBuf> {
        if name.is_empty() || name.len() > 100 || name.starts_with('.') || name.contains(['/', '\\', ':']) || name == "catalogue.json" { return Err("bad name of a package".into()) }
        Ok(self.home.join(name))
    }
    pub fn remove(&self, name: &str) -> R<()> {
        let d = self.folder(name)?;
        // Only what this store made is taken away.
        if !d.join(".package.json").is_file() { return Err(format!("not installed: {name}")) }
        std::fs::remove_dir_all(d).map_err(say)
    }
    /// Notes that a package of the engine's own collection has been fetched.
    pub fn note(&self, i: &Installed) -> R<()> {
        let d = self.folder(&i.name)?;
        if d.exists() { std::fs::remove_dir_all(&d).map_err(say)? }
        std::fs::create_dir_all(&d).map_err(say)?;
        write_whole(&d.join(".package.json"), &serde_json::to_vec(i).map_err(say)?)
    }
    /// Keeps whether the engine could use a package.
    pub fn tried(&self, name: &str, trouble: &str) -> R<()> {
        let f = self.folder(name)?.join(".package.json");
        let mut i: Installed = serde_json::from_slice(&std::fs::read(&f).map_err(say)?).map_err(say)?;
        i.tried = true; i.trouble = trouble.into();
        write_whole(&f, &serde_json::to_vec(&i).map_err(say)?)
    }
}
fn hex(d: &[u8]) -> String { d.iter().map(|b| format!("{b:02x}")).collect() }
fn useful(n: &str) -> bool { let e = n.rsplit('.').next().unwrap_or("").to_lowercase(); matches!(e.as_str(), "sty" | "cls" | "def" | "cfg" | "fd" | "clo" | "tex" | "ltx" | "bst" | "bbx" | "cbx" | "lbx" | "bib" | "ttf" | "otf" | "ttc" | "tfm" | "vf" | "pfb" | "enc" | "map" | "lua" | "code" | "dict" | "ldf" | "tikz" | "mkii") && !n.contains("/doc/") && !n.starts_with("__MACOSX") }
fn wanted(path: &str) -> bool {
    let p = path.trim_start_matches("./"); let p = p.strip_prefix("texmf-dist/").or_else(|| p.strip_prefix("RELOC/")).unwrap_or(p);
    if p.starts_with("tlpkg/") || p.starts_with("doc/") || p.starts_with("source/") { return false }
    p.starts_with("tex/") || p.starts_with("bibtex/") || ["fonts/opentype/", "fonts/truetype/", "fonts/tfm/", "fonts/vf/", "fonts/type1/", "fonts/enc/", "fonts/map/"].iter().any(|f| p.starts_with(f))
}
/// Of two files with one name the one for LaTeX is taken.
fn rank(p: &str) -> usize { ["tex/latex/", "tex/xelatex/", "tex/xetex/", "tex/generic/", "bibtex/", "fonts/"].iter().position(|r| p.contains(r)).unwrap_or(9) }

/// Reads the network's list of packages (its "tlpdb").
pub fn read_catalogue(t: &str) -> Vec<Package> {
    let mut out = vec![];
    for part in t.replace("\r\n", "\n").split("\n\n") {
        let mut p = Package::default(); let mut run = false; let mut fine = false; let mut fonts = false;
        for l in part.lines() {
            if let Some(f) = l.strip_prefix(' ') { if run { let f = f.split(' ').next().unwrap_or(""); if f.contains("/fonts/") { fonts = true } if f.contains("/tex/") || f.contains("/bibtex/") { fine = true; let n = f.rsplit('/').next().unwrap_or(""); if [".sty", ".cls", ".bst"].iter().any(|e| n.ends_with(e)) { p.files.push(n.into()) } } } continue }
            let (k, v) = l.split_once(' ').unwrap_or((l, ""));
            run = k == "runfiles";
            match k { "name" => p.name = v.into(), "category" => if !matches!(v, "Package" | "ConTeXt") { p.name.clear(); break }, "revision" => p.revision = v.parse().unwrap_or(0), "shortdesc" => p.about = v.into(), "containersize" => p.size = v.parse().unwrap_or(0), "containerchecksum" => p.sha512 = v.into(), "catalogue-version" => p.version = v.into(), "catalogue-license" => p.licence = v.into(), "catalogue-topics" => p.topics = v.into(), "depend" => if !v.contains(".ARCH") { p.needs.push(v.into()) }, _ => {} }
        }
        // Programs of a system ("name.x86_64-linux") are not packages for LaTeX.
        if !p.name.is_empty() && !p.name.contains('.') && !p.name.starts_with("00texlive") && (fine || fonts) { out.push(p) }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}
fn describe(v: &mut [Package], d: &[u8]) {
    let list: Vec<serde_json::Value> = serde_json::from_slice(d).unwrap_or_default();
    let about: std::collections::HashMap<String, &str> = list.iter().filter_map(|p| Some((p["key"].as_str()?.to_lowercase(), p["caption"].as_str()?))).collect();
    for p in v { if let Some(a) = about.get(&p.name.to_lowercase()).filter(|_| p.about.is_empty()) { p.about = words(a) } }
}
/// Text without tags.
fn words(s: &str) -> String {
    let mut o = String::new(); let mut tag = false;
    for c in s.chars() { match c { '<' => tag = true, '>' if tag => tag = false, c if !tag => o.push(c), _ => {} } }
    o.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&")
}
/// Downloads into memory.
pub fn fetch(url: &str, most: u64, stop: &AtomicBool, tell: &dyn Fn(u64, u64)) -> R<Vec<u8>> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_connect(Some(Duration::from_secs(20))).timeout_recv_response(Some(Duration::from_secs(40))).user_agent("tex-package-client").tls_config(ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build()).build().into();
    let r = agent.get(url).call().map_err(|e| format!("{url}: {e}"))?;
    let all = r.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut body = r.into_body().into_with_config().limit(most).reader();
    let mut out = vec![]; let mut b = vec![0u8; 64 << 10];
    loop {
        if stop.load(Relaxed) { return Err("stopped".into()) }
        let n = body.read(&mut b).map_err(say)?;
        if n == 0 { break }
        out.extend_from_slice(&b[..n]); tell(out.len() as u64, all);
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    const T: &str = "name 00texlive.config\ncategory TLCore\n\nname foo\ncategory Package\nrevision 12\nshortdesc Foo things\ndepend bar\ncontainersize 300\nrunfiles size=2\n RELOC/tex/latex/foo/foo.sty\n RELOC/tex/latex/foo/fooextra.sty\ncatalogue-version 1.2\n\nname foo.x86_64-linux\ncategory Package\n\nname nodoc\ncategory Package\ndocfiles size=1\n RELOC/doc/latex/x.pdf\n";
    #[test]
    fn the_catalogue_is_read_and_searched() {
        let v = read_catalogue(T);
        assert_eq!(v.len(), 1);
        assert_eq!((v[0].version.as_str(), v[0].revision, v[0].files.len()), ("1.2", 12, 2));
        let d = tempfile::tempdir().unwrap(); let s = Store::new(d.path());
        *s.list.lock().unwrap() = Some(std::sync::Arc::new(v));
        assert_eq!(s.search("things", 5).1, 1); assert_eq!(s.search("zzz", 5).1, 0);
        assert_eq!(s.owner("fooextra.sty").unwrap().name, "foo");
    }
    #[test]
    fn own_files_come_and_go() {
        let d = tempfile::tempdir().unwrap(); let s = Store::new(d.path());
        assert_eq!(s.add("my style.sty", b"\\ProvidesPackage{my}").unwrap().name, "my-style");
        assert!(d.path().join("my-style/my style.sty").is_file());
        assert_eq!(s.folders(true).len(), 1);
        assert!(s.add("x.exe", b"").is_err());
        std::fs::create_dir(d.path().join("other")).unwrap();
        assert!(s.remove("other").is_err() && s.remove("../x").is_err());
        s.remove("my-style").unwrap(); assert!(s.installed().is_empty());
    }
}
