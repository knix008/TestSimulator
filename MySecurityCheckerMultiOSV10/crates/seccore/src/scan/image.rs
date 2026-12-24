//! A container image, as docker or podman saves it: nothing in it is ever run. The layers are read one
//! by one, so what a later layer deleted is still seen.
use super::Job;
use crate::error::{err, Error, Result};
use crate::model::Finding;
use crate::vulndb::Package;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The most of one file that is read; a Go program may be this big.
const LARGEST: u64 = 160 << 20;
const TEXT: u64 = 1 << 20;

pub fn is_file(address: &str) -> bool {
    Path::new(address).is_file()
}
pub fn valid(address: &str) -> Result<()> {
    if is_file(address) { return Ok(()) }
    let a = address.trim();
    let lost = a.to_ascii_lowercase().ends_with(".tar") || a.contains('\\') || Path::new(a).is_absolute();
    if lost { return err("no-file", a) }
    if a.is_empty() || a.starts_with('-') || !a.chars().all(|c| c.is_ascii_alphanumeric() || "._-/:@".contains(c)) { return err("address", a) }
    Ok(())
}

/// A saved copy that goes away with the scan.
struct Saved(PathBuf);
impl Drop for Saved {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub fn scan(job: &Job) -> Result<()> {
    let address = job.target.address.trim();
    let saved;
    let (file, name) = if is_file(address) {
        (PathBuf::from(address), Path::new(address).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())
    } else {
        job.step("image-save", 0, 0);
        let program = super::cloud::tool("docker").or_else(|| super::cloud::tool("podman")).ok_or_else(|| Error::new("no-program", "docker"))?;
        saved = Saved(std::env::temp_dir().join(format!("mysecuritychecker-{}.tar", crate::util::random_id())));
        let (fine, _, said) = crate::util::talk(&program, &["save", "-o", &saved.0.to_string_lossy(), address], "", &[], 1200).ok_or_else(|| Error::new("timeout", "docker save"))?;
        if !fine { return err("image", crate::util::clip(said.trim(), 300)) }
        (saved.0.clone(), address.to_string())
    };
    let archive = Archive::open(&file)?;
    let (config, layers) = archive.image()?;
    let total = layers.len();
    let all = catalog_secrets(job);
    let done = std::sync::atomic::AtomicUsize::new(0);
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(8);
    let mut read = job.pool(cores, layers.into_iter().enumerate().collect(), |_, (n, blob): (usize, String)| {
        let l = archive.reader(&blob).and_then(|r| layer(r, all, &|| job.stopped()));
        job.step("layers", done.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1, total);
        Some((n, l))
    });
    job.check()?;
    read.sort_by_key(|r| r.0);
    let mut look = Look { name, ..Default::default() };
    for (n, l) in read { look.put(n, l?) }
    look.settings(&config);
    let packages = look.judge();
    job.asset("system", &look.system, "", &look.name, "");
    job.add_all(look.found);
    look.looked.iter().for_each(|r| job.looked(r));
    if all { crate::catalog::all().secrets.iter().for_each(|p| job.looked(&p.id)) }
    for (code, d) in look.notes { job.note(code, d) }
    let (system, libraries): (Vec<_>, Vec<_>) = packages.into_iter().partition(|p| p.file.ends_with("(system)"));
    for p in &system { job.asset("package", &p.name, &p.version, &look.name, &p.ecosystem) }
    for p in &libraries { job.asset("library", &p.name, &p.version, &p.file, &p.ecosystem) }
    for (n, v, at) in &look.programs { job.asset("program", n, v, at, "") }
    if job.target.flag("libraries", true) {
        job.look_up_software(&look.programs, "vuln.software")?;
        job.look_up_packages(&system, "vuln.system-package")?;
        job.look_up_packages(&libraries, "vuln.package")?;
    }
    Ok(())
}
fn catalog_secrets(job: &Job) -> bool {
    job.target.flag("secrets", true)
}

// ── the archive ──

/// Where each file of the outer archive lies: layers are read straight from there.
struct Archive {
    path: PathBuf,
    at: BTreeMap<String, (u64, u64)>,
}
impl Archive {
    fn open(path: &Path) -> Result<Archive> {
        let mut t = tar::Archive::new(File::open(path)?);
        let mut at = BTreeMap::new();
        let mut links = Vec::new();
        for e in t.entries_with_seek()? {
            let e = e.map_err(|e| Error::new("image", e))?;
            let name = clean(&e.path_bytes());
            // Old versions of docker save a layer used twice as a link.
            if let Some(l) = e.link_name_bytes() { links.push((name, clean(&l))); continue }
            at.insert(name, (e.raw_file_position(), e.size()));
        }
        for (name, to) in links {
            let real = Path::new(&name).parent().map(|p| clean(p.join(&to).to_string_lossy().replace('\\', "/").as_bytes())).unwrap_or_default();
            if let Some(p) = at.get(&real).or_else(|| at.get(&to)).copied() { at.insert(name, p); }
        }
        Ok(Archive { path: path.into(), at })
    }
    fn raw(&self, name: &str) -> Result<std::io::Take<File>> {
        let (from, size) = self.at.get(name).ok_or_else(|| Error::new("image", name))?;
        let mut f = File::open(&self.path)?;
        f.seek(SeekFrom::Start(*from))?;
        Ok(f.take(*size))
    }
    fn json(&self, name: &str) -> Result<Value> {
        let mut t = String::new();
        self.raw(name)?.take(16 << 20).read_to_string(&mut t)?;
        serde_json::from_str(&t).map_err(|e| Error::new("image", format!("{name}: {e}")))
    }
    fn reader(&self, name: &str) -> Result<Box<dyn Read>> {
        let mut start = [0u8; 4];
        let n = self.raw(name)?.read(&mut start)?;
        let f = std::io::BufReader::with_capacity(1 << 16, self.raw(name)?);
        Ok(match &start[..n] {
            [0x1f, 0x8b, ..] => Box::new(flate2::read::MultiGzDecoder::new(f)),
            [0x28, 0xb5, 0x2f, 0xfd] => Box::new(ruzstd::decoding::StreamingDecoder::new(f).map_err(|e| Error::new("image", e))?),
            _ => Box::new(f),
        })
    }
    /// The settings of the image and the names of its layers, the lowest first.
    fn image(&self) -> Result<(Value, Vec<String>)> {
        let names = |v: &Value| v.as_array().into_iter().flatten().filter_map(|l| l.as_str()).map(|l| clean(l.as_bytes())).collect::<Vec<_>>();
        if self.at.contains_key("manifest.json") {
            let m = self.json("manifest.json")?;
            let layers = names(&m[0]["Layers"]);
            if !layers.is_empty() { return Ok((self.json(&clean(m[0]["Config"].as_str().unwrap_or("").as_bytes()))?, layers)) }
        }
        let blob = |v: &Value| format!("blobs/{}", v["digest"].as_str().unwrap_or("").replace(':', "/"));
        let mut v = self.json("index.json")?;
        for _ in 0..4 {
            if v["layers"].is_array() { return Ok((self.json(&blob(&v["config"]))?, v["layers"].as_array().into_iter().flatten().map(blob).collect())) }
            let l: Vec<&Value> = v["manifests"].as_array().into_iter().flatten().filter(|m| m["platform"]["os"] != "unknown" && self.at.contains_key(&blob(m))).collect();
            let one = l.iter().find(|m| m["platform"]["architecture"] == "amd64").or(l.first()).ok_or_else(|| Error::new("image", "index.json"))?;
            v = self.json(&blob(one))?;
        }
        err("image", "index.json")
    }
}
/// "./etc//x" → "etc/x"; ".." is not followed out of the image.
fn clean(path: &[u8]) -> String {
    let p = String::from_utf8_lossy(path).replace('\\', "/");
    let mut out: Vec<&str> = Vec::new();
    for s in p.split('/') { match s { "" | "." => {} ".." => { out.pop(); } s => out.push(s) } }
    out.join("/")
}

// ── one layer ──

#[derive(Default)]
struct Layer {
    kept: Vec<(String, Vec<u8>)>,
    gone: Vec<String>,
    /// Folders whose earlier content is hidden.
    emptied: Vec<String>,
    setuid: Vec<String>,
    writable: Vec<String>,
    /// Every path, for telling what replaced what.
    paths: Vec<String>,
    found: Vec<Finding>,
    libraries: Vec<(String, Vec<Package>)>,
}
fn last(p: &str) -> &str {
    p.rsplit('/').next().unwrap_or(p)
}
/// Files about the system and its libraries.
fn wanted(p: &str) -> bool {
    matches!(p, "etc/os-release" | "usr/lib/os-release" | "etc/shadow" | "etc/passwd" | "var/lib/dpkg/status" | "lib/apk/db/installed" | "usr/lib/apk/db/installed" | "var/lib/rpm/rpmdb.sqlite" | "usr/lib/sysimage/rpm/rpmdb.sqlite" | "var/lib/rpm/Packages" | "var/lib/rpm/Packages.db" | "usr/lib/sysimage/rpm/Packages.db") || (p.starts_with("var/lib/dpkg/status.d/") && !p.ends_with(".md5sums"))
}
fn library(p: &str) -> bool {
    let n = last(p);
    (n == "package.json" && p.contains("node_modules/")) || (n == "METADATA" && p.contains(".dist-info/")) || (n == "PKG-INFO" && p.contains(".egg-info")) || (n.ends_with(".gemspec") && p.contains("/specifications/")) || p.ends_with("vendor/composer/installed.json") || n.ends_with(".deps.json") || [".jar", ".war", ".ear"].iter().any(|e| n.ends_with(e))
}
/// Places where people put things, not packages.
fn own(p: &str) -> bool {
    !["usr/share/", "usr/lib/", "usr/lib64/", "usr/include/", "usr/bin/", "usr/sbin/", "usr/local/lib/", "usr/local/include/", "usr/local/share/", "lib/", "lib64/", "bin/", "sbin/", "var/lib/", "var/cache/", "proc/", "sys/", "etc/ssl/certs/", "etc/pki/", "etc/ca-certificates/"].iter().any(|d| p.starts_with(d)) && !["/node_modules/", "/site-packages/", "/dist-packages/", "/vendor/", "/gems/", "/.git/objects/"].iter().any(|d| format!("/{p}").contains(d))
}
const SETUID: &[&str] = &["su", "sudo", "passwd", "chsh", "chfn", "chage", "gpasswd", "newgrp", "mount", "umount", "ping", "ping6", "expiry", "wall", "write", "bsd-write", "unix_chkpwd", "pam_timestamp_check", "pam_extrausers_chkpwd", "ssh-keysign", "ssh-agent", "dbus-daemon-launch-helper", "bbsuid", "crontab", "userhelper", "utempter", "pkexec", "polkit-agent-helper-1", "newuidmap", "newgidmap", "fusermount", "fusermount3", "sudoedit", "write.ul"];

fn layer(r: Box<dyn Read>, secrets: bool, stopped: &dyn Fn() -> bool) -> Result<Layer> {
    let mut out = Layer::default();
    let mut t = tar::Archive::new(r);
    for e in t.entries()? {
        if stopped() { return err("stopped", "") }
        let mut e = e.map_err(|e| Error::new("image", e))?;
        let p = clean(&e.path_bytes());
        let name = last(&p).to_string();
        let folder = p.strip_suffix(&name).unwrap_or("").to_string();
        if name == ".wh..wh..opq" { out.emptied.push(folder); continue }
        if let Some(n) = name.strip_prefix(".wh.") { out.gone.push(format!("{folder}{n}")); continue }
        let mode = e.header().mode().unwrap_or(0);
        let size = e.size();
        if !e.header().entry_type().is_file() { continue }
        out.paths.push(p.clone());
        if mode & 0o6000 != 0 && mode & 0o111 != 0 && !SETUID.contains(&name.as_str()) { out.setuid.push(p.clone()) }
        if mode & 0o002 != 0 { out.writable.push(p.clone()) }
        let (sys, lib) = (wanted(&p), library(&p));
        // A Go program names the libraries in it.
        let program = mode & 0o111 != 0 && size > 500_000 && !name.contains(".so");
        let text = secrets && size <= TEXT && size > 0 && own(&p);
        if size > LARGEST || !(sys || lib || program || text) { continue }
        let mut b = Vec::with_capacity(size as usize);
        e.read_to_end(&mut b).map_err(|e| Error::new("image", format!("{p}: {e}")))?;
        if lib { let l = libraries(&p, &b, 0); if !l.is_empty() { out.libraries.push((p.clone(), l)) } }
        if program && b.starts_with(b"\x7fELF") { let l = go(&p, &b); if !l.is_empty() { out.libraries.push((p.clone(), l)) } }
        // Examples in a manual are no secrets.
        let text = text && !["/docs/", "/doc/", "/examples/"].iter().any(|d| p.contains(d));
        if text && !b.iter().take(4096).any(|c| *c == 0) { out.found.extend(super::source::secrets_in(&p, &String::from_utf8_lossy(&b))) }
        if sys { out.kept.push((p, b)) }
    }
    Ok(out)
}

fn package(eco: &str, name: &str, version: &str, file: &str) -> Package {
    Package { ecosystem: eco.into(), name: name.trim().into(), version: version.trim().into(), file: file.into() }
}
fn libraries(p: &str, b: &[u8], depth: usize) -> Vec<Package> {
    let n = last(p);
    let text = || String::from_utf8_lossy(b).into_owned();
    let json = || serde_json::from_slice::<Value>(b).unwrap_or_default();
    let s = |v: &Value| v.as_str().unwrap_or("").to_string();
    let mut out = Vec::new();
    if n == "package.json" {
        // Only the package itself, not parts of it with a package.json of their own.
        let after = p.rsplit("node_modules/").next().unwrap_or("");
        let v = json();
        if after.matches('/').count() == 1 + usize::from(after.starts_with('@')) { out.push(package("npm", &s(&v["name"]), &s(&v["version"]), p)) }
    } else if n == "METADATA" || n == "PKG-INFO" {
        let t = text();
        let get = |k: &str| t.lines().take_while(|l| !l.is_empty()).find_map(|l| l.strip_prefix(k)).unwrap_or("").to_string();
        out.push(package("PyPI", &get("Name:"), &get("Version:"), p));
    } else if let Some(g) = n.strip_suffix(".gemspec") {
        let at = g.char_indices().rev().filter(|c| c.1 == '-').map(|c| c.0).find(|i| g[i + 1..].starts_with(|c: char| c.is_ascii_digit()) && g[i + 1..].contains('.'));
        if let Some(i) = at { out.push(package("RubyGems", &g[..i], g[i + 1..].split('-').next().unwrap_or(""), p)) }
    } else if n == "installed.json" {
        let v = json();
        for x in v["packages"].as_array().or(v.as_array()).into_iter().flatten() { out.push(package("Packagist", &s(&x["name"]), s(&x["version"]).trim_start_matches('v'), p)) }
    } else if n.ends_with(".deps.json") {
        for (k, x) in json()["libraries"].as_object().into_iter().flatten() { if x["type"] == "package" { if let Some((a, v)) = k.split_once('/') { out.push(package("NuGet", a, v, p)) } } }
    } else if let Ok(mut z) = zip::ZipArchive::new(std::io::Cursor::new(b)) {
        for i in 0..z.len().min(20_000) {
            let Ok(f) = z.by_index(i) else { continue };
            let Ok(inner) = f.name().map(|n| n.into_owned()) else { continue };
            let props = inner.starts_with("META-INF/maven/") && inner.ends_with("/pom.properties");
            let jar = depth == 0 && inner.ends_with(".jar");
            if !props && !jar { continue }
            let mut b = Vec::new();
            if f.take(LARGEST).read_to_end(&mut b).is_err() { continue }
            if jar { out.extend(libraries(&format!("{p}!{inner}"), &b, 1)); continue }
            let t = String::from_utf8_lossy(&b);
            let get = |k: &str| t.lines().find_map(|l| l.strip_prefix(k)).unwrap_or("").trim().to_string();
            out.push(package("Maven", &format!("{}:{}", get("groupId="), get("artifactId=")), &get("version="), p));
        }
    }
    out.retain(|x| !x.name.is_empty() && x.name != ":" && !x.version.is_empty());
    out
}
/// Where an address of a running program lies in its file (64 bit, little endian).
fn file_offset(b: &[u8], address: u64) -> Option<usize> {
    let n = |at: usize, len: usize| Some(b.get(at..at + len)?.iter().rev().fold(0u64, |a, c| a << 8 | u64::from(*c)));
    if b.get(4..6)? != [2, 1] { return None }
    let (table, size, count) = (n(32, 8)? as usize, n(54, 2)? as usize, n(56, 2)? as usize);
    (0..count).find_map(|i| {
        let h = table.checked_add(i * size)?;
        let (kind, offset, start, length) = (n(h, 4)?, n(h + 8, 8)?, n(h + 16, 8)?, n(h + 32, 8)?);
        (kind == 1 && (start..start.checked_add(length)?).contains(&address)).then(|| (offset + address - start) as usize)
    })
}
/// The list of modules the Go compiler writes into a program.
fn go(p: &str, b: &[u8]) -> Vec<Package> {
    const MAGIC: &[u8] = b"\xff Go buildinf:";
    let Some(at) = b.chunks_exact(16).position(|c| c.starts_with(MAGIC)).map(|i| i * 16) else { return vec![] };
    // Since Go 1.18 the two texts follow; before, addresses of them do.
    let texts = || -> Option<(&[u8], &[u8])> {
        if b.get(at + 15)? & 2 == 0 {
            let number = |at: usize| Some(u64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?));
            let one = |at: usize| { let head = file_offset(b, number(at)?)?; let from = file_offset(b, number(head)?)?; b.get(from..from.checked_add(number(head + 8)? as usize)?) };
            return Some((one(at + 16)?, one(at + 24).unwrap_or(&[])));
        }
        let mut i = at + 32;
        let mut one = || {
            let (mut n, mut shift) = (0usize, 0);
            loop {
                let c = *b.get(i)?;
                i += 1;
                n |= usize::from(c & 0x7f) << shift;
                shift += 7;
                if c & 0x80 == 0 { break }
                if shift > 28 { return None }
            }
            let t = b.get(i..i.checked_add(n)?)?;
            i += n;
            Some(t)
        };
        Some((one()?, one().unwrap_or(&[])))
    };
    let mut out = Vec::new();
    let Some((version, mods)) = texts() else { return out };
    let version = String::from_utf8_lossy(version);
    if let Some(v) = version.strip_prefix("go") { out.push(package("Go", "stdlib", v.split([' ', '-']).next().unwrap_or(""), p)) }
    let mods = String::from_utf8_lossy(mods);
    let mut dep: Option<(String, String)> = None;
    for l in mods.lines() {
        let f: Vec<&str> = l.split('\t').collect();
        match f[..] {
            ["dep", n, v, ..] => { if let Some((n, v)) = dep.replace((n.into(), v.into())) { out.push(package("Go", &n, v.trim_start_matches('v'), p)) } }
            // Replaced by another one.
            ["=>", n, v, ..] => dep = Some((n.into(), v.into())),
            _ => {}
        }
    }
    if let Some((n, v)) = dep { out.push(package("Go", &n, v.trim_start_matches('v'), p)) }
    out.retain(|x| x.version != "(devel)");
    out
}

// ── the whole ──

#[derive(Default)]
struct Look {
    name: String,
    system: String,
    files: BTreeMap<String, Vec<u8>>,
    libraries: BTreeMap<String, Vec<Package>>,
    setuid: BTreeSet<String>,
    writable: BTreeSet<String>,
    programs: Vec<(String, String, String)>,
    found: Vec<Finding>,
    looked: BTreeSet<&'static str>,
    notes: Vec<(&'static str, String)>,
}
impl Look {
    /// Lays one layer over those before.
    fn put(&mut self, n: usize, l: Layer) {
        let mut hide = |f: &dyn Fn(&str) -> bool| {
            self.files.retain(|p, _| !f(p));
            self.libraries.retain(|p, _| !f(p));
            self.setuid.retain(|p| !f(p));
            self.writable.retain(|p| !f(p));
        };
        for d in &l.emptied { hide(&|p| p.starts_with(d.as_str())) }
        for g in &l.gone { hide(&|p| p == g || p.strip_prefix(g.as_str()).is_some_and(|r| r.starts_with('/'))) }
        let new: BTreeSet<&str> = l.paths.iter().map(String::as_str).collect();
        hide(&|p| new.contains(p));
        self.files.extend(l.kept);
        self.libraries.extend(l.libraries);
        self.setuid.extend(l.setuid);
        self.writable.extend(l.writable);
        let name = &self.name;
        self.found.extend(l.found.into_iter().map(|mut f| { f.location = format!("{name}: {} (layer {})", f.location, n + 1); f }));
    }
    fn is(&mut self, rule: &'static str, bad: bool, more: impl FnOnce(Finding) -> Finding) {
        self.looked.insert(rule);
        if bad { self.found.push(more(Finding::of(rule, &self.name))) }
    }
    fn settings(&mut self, config: &Value) {
        let c = &config["config"];
        let user = c["User"].as_str().unwrap_or("").split(':').next().unwrap_or("").to_string();
        self.is("image.root", ["", "0", "root"].contains(&user.as_str()), |f| f.evidence(format!("User = \"{user}\"")));
        let secret = regex::Regex::new(r"(?i)(passw(or)?d|passwd|secret|token|api_?key|private_?key|access_?key)").expect("a fixed pattern");
        let mut names = Vec::new();
        for e in c["Env"].as_array().into_iter().flatten().filter_map(|e| e.as_str()) {
            let (k, v) = e.split_once('=').unwrap_or((e, ""));
            // Official images tell what they are made for this way.
            if let Some(n) = k.strip_suffix("_VERSION").filter(|_| v.trim_start_matches('v').starts_with(|c: char| c.is_ascii_digit())) {
                let n = n.to_lowercase();
                let n = match n.as_str() { "node" => "node.js", "tomcat" => "apache tomcat", "httpd" => "apache", "python" => "python 3", "pg" => "postgresql", "mongo" => "mongodb", "golang" => "go", "es" => "elasticsearch", n => n };
                self.programs.push((n.into(), v.trim_start_matches('v').split(['-', '+', '~', ':']).next().unwrap_or("").into(), self.name.clone()));
            }
            let empty = v.len() < 4 || v.starts_with('/') || ["true", "false", "none", "null"].contains(&v.to_lowercase().as_str()) || v.starts_with("http") && !v.contains('@');
            if !empty && secret.is_match(k) || !super::source::secrets_in("env", e).is_empty() { names.push((k.to_string(), crate::util::mask(v))) }
        }
        self.is("image.secret-env", !names.is_empty(), |f| f.param("name", names.iter().map(|n| n.0.as_str()).collect::<Vec<_>>().join(", ")).evidence(names.iter().map(|n| format!("{}={}", n.0, n.1)).collect::<Vec<_>>().join("\n")));
        let told = regex::Regex::new(r#"(?i)(?:passw(?:or)?d|secret|token|api_?key)\w*=['"]?([^\s'"$]{6,})"#).expect("a fixed pattern");
        let mut said = Vec::new();
        for h in config["history"].as_array().into_iter().flatten().filter_map(|h| h["created_by"].as_str()) {
            // What ENV says was told already.
            if h.trim_start_matches("/bin/sh -c #(nop)").trim_start().starts_with("ENV ") { continue }
            if !super::source::secrets_in("history", h).is_empty() || told.is_match(h) {
                let masked = told.replace_all(&super::source::hide(h), |c: &regex::Captures| c[0].replace(&c[1], &crate::util::mask(&c[1]))).into_owned();
                said.push(crate::util::clip(&masked, 200));
            }
        }
        self.is("image.secret-history", !said.is_empty(), |f| f.evidence(said.join("\n")));
        let days = config["created"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).map(|t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_days());
        // Builds made to be the same every time have a made-up date.
        if let Some(d) = days.filter(|d| *d < 9000) { self.is("image.old", d > 180, |f| f.param("days", d).evidence(config["created"].as_str().unwrap_or(""))) }
        let ports: Vec<String> = c["ExposedPorts"].as_object().into_iter().flatten().map(|(p, _)| p.split('/').next().unwrap_or("").to_string()).filter(|p| ["22", "23", "2222", "2375", "2376", "3389", "5900", "9229", "5005"].contains(&p.as_str())).collect();
        self.is("image.admin-port", !ports.is_empty(), |f| f.param("port", ports.join(", ")));
        self.is("image.no-healthcheck", c["Healthcheck"].is_null(), |f| f);
    }
    fn judge(&mut self) -> Vec<Package> {
        let text = |l: &Look, p: &str| l.files.get(p).map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
        let release = Some(text(self, "etc/os-release")).filter(|t| !t.is_empty()).unwrap_or_else(|| text(self, "usr/lib/os-release"));
        let get = |k: &str| release.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix('=')).unwrap_or("").trim_matches(['"', '\'']).to_string();
        let (id, version) = (get("ID"), get("VERSION_ID"));
        self.system = if release.is_empty() { "-".into() } else { get("PRETTY_NAME") };
        let end = super::host::linux_end(&id, &version);
        let system = self.system.clone();
        self.is("image.os-eol", end.is_some_and(super::host::ended), |f| f.param("name", system).param("date", end.unwrap_or("")));
        let shells: BTreeSet<String> = text(self, "etc/passwd").lines().filter(|l| !l.ends_with("nologin") && !l.ends_with("/false")).filter_map(|l| l.split(':').next().map(String::from)).collect();
        let open: Vec<String> = text(self, "etc/shadow").lines().filter_map(|l| { let mut f = l.split(':'); Some((f.next()?.to_string(), f.next()?.to_string())) }).filter(|(n, p)| p.is_empty() && shells.contains(n)).map(|x| x.0).collect();
        self.is("image.empty-password", !open.is_empty(), |f| f.param("name", open.join(", ")).evidence("/etc/shadow"));
        let l: Vec<String> = self.setuid.iter().map(|p| format!("/{p}")).collect();
        self.is("image.setuid", !l.is_empty(), |f| f.param("name", l.iter().take(5).cloned().collect::<Vec<_>>().join(", ")).evidence(l.iter().take(50).cloned().collect::<Vec<_>>().join("\n")));
        let l: Vec<String> = self.writable.iter().map(|p| format!("/{p}")).collect();
        self.is("image.world-writable", !l.is_empty(), |f| f.param("count", l.len()).param("name", l.iter().take(3).cloned().collect::<Vec<_>>().join(", ")).evidence(l.iter().take(50).cloned().collect::<Vec<_>>().join("\n")));
        let mut out = Vec::new();
        let place = format!("{} (system)", self.name);
        match ecosystem(&id, &version) {
            Some(eco) => {
                for (p, b) in &self.files {
                    let t = || String::from_utf8_lossy(b).into_owned();
                    let l = if p.starts_with("var/lib/dpkg/status") { dpkg(&t()) } else if p.ends_with("apk/db/installed") { apk(&t()) } else if p.ends_with("rpmdb.sqlite") { rpm(b) } else { continue };
                    out.extend(l.into_iter().map(|(n, v)| package(&eco, &n, &v, &place)));
                }
                // Older systems keep the list in a format of a database nobody uses any more.
                if out.is_empty() && self.files.keys().any(|p| p.contains("rpm/Packages")) { self.notes.push(("no-package-data", format!("{system} (rpm)", system = self.system))) }
            }
            None => self.notes.push(("no-package-data", if id.is_empty() { "-".into() } else { format!("{id} {version}") })),
        }
        for l in self.libraries.values() { out.extend(l.iter().cloned().map(|mut p| { p.file = format!("{}: {}", self.name, p.file); p })) }
        out.sort();
        out.dedup();
        out
    }
}

/// How the vulnerability data calls a system.
pub fn ecosystem(id: &str, version: &str) -> Option<String> {
    let major = version.split('.').next().unwrap_or("");
    Some(match id {
        "debian" => format!("Debian:{major}"),
        "ubuntu" if version.ends_with(".04") && major.parse::<u32>().is_ok_and(|m| m % 2 == 0) => format!("Ubuntu:{version}:LTS"),
        "ubuntu" => format!("Ubuntu:{version}"),
        "alpine" => format!("Alpine:v{}", version.split('.').take(2).collect::<Vec<_>>().join(".")),
        "rocky" => format!("Rocky Linux:{major}"),
        "almalinux" => format!("AlmaLinux:{major}"),
        "wolfi" => "Wolfi".into(),
        "chainguard" => "Chainguard".into(),
        "opensuse-leap" => format!("openSUSE:Leap {version}"),
        _ => return None,
    })
}
/// Source packages, as Debian and Ubuntu name them in their advisories.
pub fn dpkg(text: &str) -> Vec<(String, String)> {
    text.replace("\r\n", "\n").split("\n\n").filter_map(|b| {
        let get = |k: &str| b.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix(':')).map(str::trim).unwrap_or("");
        let (name, version, status) = (get("Package"), get("Version"), get("Status"));
        if name.is_empty() || version.is_empty() || !(status.is_empty() || status.ends_with(" installed")) { return None }
        let source = get("Source");
        // "Source: glibc (2.36-9)" when the version differs.
        Some(match source.split_once(" (") { Some((n, v)) => (n.into(), v.trim_end_matches(')').into()), None => (if source.is_empty() { name } else { source }.into(), version.into()) })
    }).collect()
}
pub fn apk(text: &str) -> Vec<(String, String)> {
    text.split("\n\n").filter_map(|b| {
        let get = |k: &str| b.lines().find_map(|l| l.strip_prefix(k)).unwrap_or("");
        let origin = if get("o:").is_empty() { get("P:") } else { get("o:") };
        (!origin.is_empty()).then(|| (origin.to_string(), get("V:").to_string()))
    }).collect()
}
/// The SQLite database of rpm: each row holds the header of one package.
fn rpm(b: &[u8]) -> Vec<(String, String)> {
    let read = || -> rusqlite::Result<Vec<Vec<u8>>> {
        let mut db = rusqlite::Connection::open_in_memory()?;
        // A copy in memory cannot use a write-ahead log.
        let mut copy = b.to_vec();
        if copy.len() > 20 { copy[18] = 1; copy[19] = 1 }
        db.deserialize_read_exact("main", std::io::Cursor::new(&copy), copy.len(), true)?;
        let mut q = db.prepare("SELECT blob FROM Packages")?;
        let l = q.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(l)
    };
    read().unwrap_or_default().iter().filter_map(|h| rpm_header(h)).collect()
}
fn rpm_header(h: &[u8]) -> Option<(String, String)> {
    let n = |at: usize| Some(u32::from_be_bytes(h.get(at..at + 4)?.try_into().ok()?) as usize);
    let count = n(0)?;
    if count > 100_000 { return None }
    let data = 8 + count * 16;
    let mut all: BTreeMap<usize, String> = BTreeMap::new();
    for i in 0..count {
        let (tag, kind, offset) = (n(8 + i * 16)?, n(12 + i * 16)?, n(16 + i * 16)?);
        if !(1000..=1003).contains(&tag) { continue }
        let at = data.checked_add(offset)?;
        // 4: a number, 6: a text that ends with a zero.
        let v = match kind { 4 => n(at)?.to_string(), 6 => String::from_utf8_lossy(h.get(at..)?.split(|c| *c == 0).next()?).into_owned(), _ => continue };
        all.insert(tag, v);
    }
    let name = all.remove(&1000)?;
    // The keys that sign packages stand among them.
    if name == "gpg-pubkey" { return None }
    let epoch = all.remove(&1003).filter(|e| e != "0").map(|e| format!("{e}:")).unwrap_or_default();
    Some((name, format!("{epoch}{}-{}", all.get(&1001)?, all.get(&1002)?)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tarred(files: &[(&str, &[u8], u32)]) -> Vec<u8> {
        let mut t = tar::Builder::new(Vec::new());
        for (n, b, mode) in files {
            let mut h = tar::Header::new_gnu();
            h.set_size(b.len() as u64);
            h.set_mode(*mode);
            t.append_data(&mut h, n, *b).unwrap();
        }
        t.into_inner().unwrap()
    }
    fn zipped(files: &[(&str, &[u8])]) -> Vec<u8> {
        use std::io::Write;
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (n, b) in files { z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(b).unwrap() }
        z.finish().unwrap().into_inner()
    }
    fn go_program() -> Vec<u8> {
        let mut b = b"\x7fELF".to_vec();
        b.resize(64, 0);
        b.extend(b"\xff Go buildinf:");
        b.extend([8, 2]);
        b.resize(96, 0);
        b.push(8);
        b.extend(b"go1.21.3");
        let mods = format!("{0}path\tcmd\nmod\tx\t(devel)\t\ndep\tgolang.org/x/net\tv0.1.0\th1:a\ndep\tgithub.com/a/b\tv1.0.0\n=>\tgithub.com/c/d\tv1.2.0\th1:b\n{0}", "0123456789abcdef");
        let n = mods.len();
        b.extend([(n & 0x7f) as u8 | 0x80, (n >> 7) as u8]);
        b.extend(mods.as_bytes());
        b.resize(600_016, 0);
        b
    }

    #[test]
    fn a_careless_image_is_read_layer_by_layer() {
        use std::io::Write;
        let key = format!("[default]\naws_access_key_id = AKIA{}\n", "Q7RTYU3EXAMPLZ2W".replace("EXAMPL", "K5JHGF"));
        let jar = zipped(&[("META-INF/maven/a/b/pom.properties", b"groupId=org.a\nartifactId=b\nversion=1.0\n")]);
        let war = zipped(&[("WEB-INF/lib/x.jar", &jar)]);
        let one = tarred(&[
            ("etc/os-release", b"ID=debian\nVERSION_ID=\"9\"\nPRETTY_NAME=\"Debian 9\"\n", 0o644),
            ("etc/passwd", b"root:x:0:0:root:/root:/bin/sh\nsvc:x:1:1::/:/usr/sbin/nologin\n", 0o644),
            ("etc/shadow", b"root::1:0:9:7:::\nsvc::1::::::\n", 0o640),
            ("var/lib/dpkg/status", b"Package: libc6\nStatus: install ok installed\nSource: glibc (2.24-11)\nVersion: 2.24-11+b1\n\nPackage: gone\nStatus: deinstall ok config-files\nVersion: 1\n", 0o644),
            ("root/.aws/credentials", key.as_bytes(), 0o600),
            ("app/node_modules/lodash/package.json", br#"{"name":"lodash","version":"4.17.4"}"#, 0o644),
            ("app/node_modules/lodash/fp/package.json", br#"{"name":"inner","version":"1.0"}"#, 0o644),
            ("app/node_modules/old/package.json", br#"{"name":"old","version":"1.0.0"}"#, 0o644),
            ("usr/lib/python3/site-packages/flask-1.0.dist-info/METADATA", b"Metadata-Version: 2\nName: Flask\nVersion: 1.0\n\nText Version: 9\n", 0o644),
            ("usr/lib/ruby/gems/3/specifications/rack-test-2.0.1.gemspec", b"", 0o644),
            ("srv/app.war", &war, 0o644),
            ("srv/x.deps.json", br#"{"libraries":{"Newtonsoft.Json/9.0.1":{"type":"package"},"Own/1.0":{"type":"project"}}}"#, 0o644),
            ("usr/local/bin/tool", &go_program(), 0o755),
            ("usr/local/bin/odd", b"x", 0o4755),
            ("usr/bin/passwd", b"x", 0o4755),
        ]);
        let two = tarred(&[("root/.aws/.wh.credentials", b"", 0), ("app/node_modules/.wh.old", b"", 0), ("app/config", b"x", 0o666)]);
        let gz = { let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()); e.write_all(&one).unwrap(); e.finish().unwrap() };
        let config = json!({ "created": "2021-01-01T00:00:00Z", "config": { "Env": ["PATH=/bin", "DB_PASSWORD=hunter2345", "TOKEN_FILE=/run/x", "NODE_VERSION=v16.20.2"], "ExposedPorts": { "22/tcp": {}, "80/tcp": {} } }, "history": [{ "created_by": "RUN /bin/sh -c curl -u x --data token=abcdef123456 y" }, { "created_by": "/bin/sh -c #(nop)  ENV DB_PASSWORD=hunter2345" }] });
        let manifest = json!([{ "Config": "c.json", "Layers": ["1/layer.tar", "2/layer.tar"] }]);
        let (config, manifest) = (config.to_string(), manifest.to_string());
        let all = tarred(&[("1/layer.tar", &gz, 0o644), ("2/layer.tar", &two, 0o644), ("c.json", config.as_bytes(), 0o644), ("manifest.json", manifest.as_bytes(), 0o644)]);
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("shop.tar");
        std::fs::write(&file, all).unwrap();
        let a = Archive::open(&file).unwrap();
        let (config, layers) = a.image().unwrap();
        let mut look = Look { name: "shop".into(), ..Default::default() };
        for (n, l) in layers.iter().enumerate() { look.put(n, layer(a.reader(l).unwrap(), true, &|| false).unwrap()) }
        look.settings(&config);
        let packages = look.judge();
        let mut l: Vec<String> = packages.iter().map(|p| format!("{} {} {}", p.ecosystem, p.name, p.version)).collect();
        l.sort();
        assert_eq!(l, ["Debian:9 glibc 2.24-11", "Go github.com/c/d 1.2.0", "Go golang.org/x/net 0.1.0", "Go stdlib 1.21.3", "Maven org.a:b 1.0", "NuGet Newtonsoft.Json 9.0.1", "PyPI Flask 1.0", "RubyGems rack-test 2.0.1", "npm lodash 4.17.4"]);
        let mut r: Vec<&str> = look.found.iter().map(|f| f.rule.as_str()).collect();
        r.sort();
        assert_eq!(r, ["image.admin-port", "image.empty-password", "image.no-healthcheck", "image.old", "image.os-eol", "image.root", "image.secret-env", "image.secret-history", "image.setuid", "image.world-writable", "secret.aws"]);
        let of = |r: &str| look.found.iter().find(|f| f.rule == r).unwrap();
        // Deleted later, but still in the image.
        assert_eq!(of("secret.aws").location, "shop: root/.aws/credentials:2 (layer 1)");
        assert_eq!(of("image.secret-env").params["name"], "DB_PASSWORD");
        assert!(!of("image.secret-env").evidence.contains("hunter2345") && !of("image.secret-history").evidence.contains("abcdef123456"));
        assert_eq!(of("image.empty-password").params["name"], "root");
        assert!(look.looked.len() >= 10);
        assert_eq!(look.programs, [("node.js".to_string(), "16.20.2".to_string(), "shop".to_string())]);
    }
    #[test]
    fn the_newer_layout_with_an_index() {
        let layer = tarred(&[("etc/os-release", b"ID=alpine\nVERSION_ID=3.10.9\nPRETTY_NAME=\"Alpine 3.10\"", 0o644), ("lib/apk/db/installed", b"P:libssl\nV:1.1.1k-r0\no:openssl\n\nP:musl\nV:1.1.22-r3\n", 0o644)]);
        let m = json!({ "config": { "digest": "sha256:c" }, "layers": [{ "digest": "sha256:l" }] }).to_string();
        let i = json!({ "manifests": [{ "digest": "sha256:u", "platform": { "os": "unknown" } }, { "digest": "sha256:m", "platform": { "os": "linux", "architecture": "arm64" } }] }).to_string();
        let all = tarred(&[("index.json", i.as_bytes(), 0o644), ("blobs/sha256/m", m.as_bytes(), 0o644), ("blobs/sha256/c", br#"{"config":{"User":"app","Healthcheck":{}}}"#, 0o644), ("blobs/sha256/l", &layer, 0o644), ("blobs/sha256/u", b"{}", 0o644)]);
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("x.tar");
        std::fs::write(&file, all).unwrap();
        let a = Archive::open(&file).unwrap();
        let (config, layers) = a.image().unwrap();
        let mut look = Look::default();
        look.put(0, super::layer(a.reader(&layers[0]).unwrap(), true, &|| false).unwrap());
        look.settings(&config);
        let l: Vec<String> = look.judge().iter().map(|p| format!("{} {} {}", p.ecosystem, p.name, p.version)).collect();
        assert_eq!(l, ["Alpine:v3.10 musl 1.1.22-r3", "Alpine:v3.10 openssl 1.1.1k-r0"]);
        assert_eq!(look.found.iter().map(|f| f.rule.as_str()).collect::<Vec<_>>(), ["image.os-eol"]);
    }
    #[test]
    fn package_headers_of_rpm() {
        let entry = |tag: u32, kind: u32, at: u32| [tag, kind, at, 1].iter().flat_map(|n| n.to_be_bytes()).collect::<Vec<u8>>();
        let data = b"bash\05.1.8\09.el9\0\0\0\0\0\x02".to_vec();
        let mut h = 4u32.to_be_bytes().to_vec();
        h.extend((data.len() as u32).to_be_bytes());
        for e in [entry(1000, 6, 0), entry(1001, 6, 5), entry(1002, 6, 11), entry(1003, 4, 18)] { h.extend(e) }
        h.extend(data);
        assert_eq!(rpm_header(&h), Some(("bash".into(), "2:5.1.8-9.el9".into())));
        assert_eq!(rpm_header(&[0, 0, 0, 9, 1]), None);
    }
    #[test]
    fn names_of_images() {
        for a in ["nginx", "ghcr.io/a/b:1.2", "a@sha256:00"] { assert!(valid(a).is_ok(), "{a}") }
        for a in ["", "-o x", "a b", "C:\\x\\y.tar", "x.tar", "a;b"] { assert!(valid(a).is_err(), "{a}") }
        assert_eq!(clean(b"./a/../../etc//x"), "etc/x");
    }
}
