//! What the page asks of the computer it works on: files of a project, typesetting, packages, earlier versions.
//! The desktop program calls it directly; the server does the same for a project it keeps, with `server` on.
//!
//! `call(method, arguments, bytes)` → (answer, bytes).
use crate::build::{build, Job, Report};
use crate::store::{Installed, Store};
use crate::{engine, say, trial, write_whole, R};
use latexcore::util::{tidy, Args};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

pub struct Desk {
    home: PathBuf,
    pub store: Store,
    /// Strangers write the documents: they read nothing but their project and start no programs.
    server: bool,
    running: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Folders with fonts and files that come with the program.
    pub with: Vec<PathBuf>,
    /// The engine's own store, when it is not the one in `home` (the tests share one).
    pub cache: Option<PathBuf>,
}
const HIDDEN: [&str; 4] = ["node_modules", "__MACOSX", "$RECYCLE.BIN", "System Volume Information"];
const MOST: usize = 5000;
/// Endings of files with words in them.
pub const TEXT: [&str; 24] = ["tex", "bib", "sty", "cls", "bst", "txt", "md", "markdown", "csv", "tsv", "def", "cfg", "ltx", "tikz", "log", "aux", "toc", "py", "r", "json", "bbx", "cbx", "dtx", "ins"];
pub fn is_text(p: &str) -> bool { let e = p.rsplit('.').next().unwrap_or("").to_lowercase(); TEXT.contains(&e.as_str()) }
fn now() -> u64 { std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
fn time(p: &Path) -> u64 { std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64) }
fn mark(s: &str) -> String { let mut h: u64 = 0xcbf2_9ce4_8422_2325; for b in s.bytes() { h = (h ^ b as u64).wrapping_mul(0x100_0000_01b3) } format!("{h:016x}") }

pub type Tell<'a> = &'a (dyn Fn(&str, &str) + Sync);
impl Desk {
    pub fn new(home: &Path, server: bool) -> Desk { Desk { home: home.into(), store: Store::new(&home.join("packages")), server, running: Mutex::default(), with: vec![], cache: std::env::var_os("MYOMNIDOCS_TEST_CACHE").map(PathBuf::from) } }
    pub fn cache(&self) -> PathBuf { self.cache.clone().unwrap_or_else(|| self.home.join("tex/cache")) }
    /// The first start: the engine's store as it came with the program, so that it works without a network.
    pub fn seed(&self, zip: &Path) -> R<bool> {
        let to = self.cache();
        if to.join("bundles").is_dir() || !zip.is_file() { return Ok(false) }
        let part = to.with_file_name(".cache-new"); let _ = std::fs::remove_dir_all(&part);
        unzip(&std::fs::read(zip).map_err(say)?, &part, 2 << 30)?;
        // (Says that this very folder may be written to by the engine; it holds for no copy.)
        let _ = std::fs::remove_file(part.join(".engine-may-write"));
        let _ = std::fs::create_dir_all(to.parent().unwrap_or(&to)); let _ = std::fs::remove_dir(&to);
        std::fs::rename(&part, &to).map_err(say)?;
        Ok(true)
    }
    /// The folder a project is typeset in.
    pub fn out(&self, root: &Path, main: &str) -> PathBuf { self.home.join("tex/out").join(mark(&format!("{}|{main}", root.display()))) }
    fn past(&self, root: &Path) -> PathBuf { self.home.join("history").join(mark(&root.display().to_string())) }
    fn place(&self, root: &Path, path: &str) -> R<PathBuf> {
        let t = tidy(path);
        if t.is_empty() || t.contains(':') || path.contains("..") && tidy(path) != path.replace('\\', "/") { return Err(format!("bad path: {path}")) }
        let p = root.join(&t);
        if self.server {
            // A link must not lead out of the project.
            let mut d = p.as_path();
            while !d.exists() { d = d.parent().ok_or("bad path")? }
            let (real, home) = (std::fs::canonicalize(d).map_err(say)?, std::fs::canonicalize(root).map_err(say)?);
            if !real.starts_with(home) { return Err(format!("bad path: {path}")) }
        }
        Ok(p)
    }
    fn begin(&self, op: &str) -> Arc<AtomicBool> { let f = Arc::new(AtomicBool::new(false)); if !op.is_empty() { self.running.lock().unwrap_or_else(|e| e.into_inner()).insert(op.into(), f.clone()); } f }
    fn end(&self, op: &str) { self.running.lock().unwrap_or_else(|e| e.into_inner()).remove(op); }

    pub fn call(&self, method: &str, v: &Value, bytes: &[u8], tell: Tell) -> R<(Value, Vec<u8>)> {
        let root = PathBuf::from(v.s("root")); let op = v.s("op").to_string();
        let val = |v: Value| Ok((v, vec![]));
        match method {
            // --- files
            "files" => { let mut o = vec![]; list(&root, &root, &mut o); val(json!(o)) }
            "read" => { let p = self.place(&root, v.s("path"))?; let d = std::fs::read(&p).map_err(|e| format!("{}: {e}", v.s("path")))?; Ok((json!({ "time": time(&p) }), d)) }
            "time" => val(json!(time(&self.place(&root, v.s("path"))?))),
            "write" => {
                let p = self.place(&root, v.s("path"))?;
                if let Some(d) = p.parent() { std::fs::create_dir_all(d).map_err(say)? }
                self.keep(&root, v.s("path"), &p, v.b("mark"));
                write_whole(&p, bytes)?; val(json!({ "time": time(&p) }))
            }
            "mkdir" => { std::fs::create_dir_all(self.place(&root, v.s("path"))?).map_err(say)?; val(json!(true)) }
            "rename" => {
                let (a, b) = (self.place(&root, v.s("path"))?, self.place(&root, v.s("to"))?);
                if b.exists() && a.to_string_lossy().to_lowercase() != b.to_string_lossy().to_lowercase() { return Err(format!("already there: {}", v.s("to"))) }
                if let Some(d) = b.parent() { std::fs::create_dir_all(d).map_err(say)? }
                std::fs::rename(a, b).map_err(say)?; val(json!(true))
            }
            // Kept for a while, so that it can be brought back.
            "remove" => {
                let p = self.place(&root, v.s("path"))?;
                let to = self.past(&root).join("removed").join(now().to_string()); std::fs::create_dir_all(&to).map_err(say)?;
                let name = p.file_name().ok_or("bad path")?; let new = to.join(name);
                if std::fs::rename(&p, &new).is_err() { copy(&p, &new)?; if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) }.map_err(say)? }
                std::fs::write(to.join(".path"), tidy(v.s("path"))).map_err(say)?;
                val(json!(true))
            }
            "removed" => { let mut o: Vec<Value> = std::fs::read_dir(self.past(&root).join("removed")).into_iter().flatten().flatten().filter_map(|e| Some(json!({ "time": e.file_name().to_string_lossy().parse::<u64>().ok()?, "path": std::fs::read_to_string(e.path().join(".path")).ok()? }))).collect(); o.sort_by_key(|x| std::cmp::Reverse(x["time"].as_u64())); val(json!(o)) }
            "restore" => {
                let d = self.past(&root).join("removed").join(v.i("time").unwrap_or(0).to_string());
                let path = std::fs::read_to_string(d.join(".path")).map_err(say)?; let to = self.place(&root, &path)?;
                if to.exists() { return Err(format!("already there: {path}")) }
                if let Some(p) = to.parent() { std::fs::create_dir_all(p).map_err(say)? }
                let from = d.join(to.file_name().ok_or("bad path")?);
                if std::fs::rename(&from, &to).is_err() { copy(&from, &to)? }
                let _ = std::fs::remove_dir_all(d); val(json!(path))
            }
            "find" => val(find(&root, v)),
            "versions" => { let d = self.past(&root).join(mark(&tidy(v.s("path")))); let mut o: Vec<Value> = std::fs::read_dir(d).into_iter().flatten().flatten().filter_map(|e| Some(json!({ "time": e.path().file_stem()?.to_string_lossy().parse::<u64>().ok()?, "size": e.metadata().ok()?.len() }))).collect(); o.sort_by_key(|x| std::cmp::Reverse(x["time"].as_u64())); val(json!(o)) }
            "version" => Ok((Value::Null, std::fs::read(self.past(&root).join(mark(&tidy(v.s("path")))).join(format!("{}.old", v.i("time").unwrap_or(0)))).map_err(say)?)),
            "zip" => { let mut files = vec![]; list(&root, &root, &mut files); let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![])); let how = zip::write::SimpleFileOptions::default(); for f in files.iter().filter(|f| !f["dir"].as_bool().unwrap_or(false)) { let n = f["path"].as_str().unwrap_or(""); z.start_file(n, how).map_err(say)?; let new = v["unsaved"].as_array().into_iter().flatten().find(|x| tidy(x.s("path")) == n).map(|x| x.s("text").as_bytes().to_vec()); let b = match new { Some(b) => b, None => std::fs::read(root.join(n)).map_err(say)? }; z.write_all(&b).map_err(say)?; } Ok((Value::Null, z.finish().map_err(say)?.into_inner())) }
            "unzip" => { std::fs::create_dir_all(&root).map_err(say)?; val(json!(unzip(bytes, &root, 300 << 20)?)) }
            // --- typesetting
            "engines" => { let own = places(v); let mut all = json!(engine::all(if self.server { &[] } else { &own })); if self.server { for e in all.as_array_mut().into_iter().flatten() { e["path"] = json!("") } } val(all) }
            "build" => {
                let stop = self.begin(&op); let r = self.build(&root, v, &stop, &|t| tell(&op, t)); self.end(&op);
                let mut r = r?;
                if self.server { careful(&mut r) }
                let (pdf, sync) = (r.pdf.is_some(), r.sync.is_some());
                let mut j = json!(r); j["pdf"] = json!(pdf); j["sync"] = json!(sync);
                for k in ["strange", "written"] { if self.server { j[k] = json!(j[k].as_array().map_or(0, Vec::len)) } }
                val(j)
            }
            // A text that belongs to no project (a Markdown file to be printed): typeset by itself.
            "typeset" => {
                let d = self.home.join("tex/own").join(mark(&String::from_utf8_lossy(bytes))); std::fs::create_dir_all(&d).map_err(say)?; std::fs::write(d.join("main.tex"), bytes).map_err(say)?;
                let stop = self.begin(&op); let r = self.build(&d, &json!({ "main": "main.tex", "seconds": 120 }), &stop, &|t| tell(&op, t)); self.end(&op);
                let r = r.map(|mut r| { if self.server { careful(&mut r) } r }); let pdf = r.as_ref().ok().and_then(|r| r.pdf.as_ref()).and_then(|p| std::fs::read(p).ok()); let _ = std::fs::remove_dir_all(self.out(&d, "main.tex")); let _ = std::fs::remove_dir_all(&d);
                match (pdf, r) { (Some(p), _) => Ok((json!(true), p)), (_, Err(e)) => Err(e), (_, Ok(r)) => Err(r.notes.into_iter().find(|n| n.level == "error").map_or("no PDF came out".into(), |n| n.text)) }
            }
            "stop" => { if let Some(f) = self.running.lock().unwrap_or_else(|e| e.into_inner()).get(&op) { f.store(true, Relaxed) } val(json!(true)) }
            "result" => { let main = tidy(v.s("main")); let stem = Path::new(&main).file_stem().unwrap_or_default().to_string_lossy().into_owned(); let e = match v.s("what") { "pdf" => "pdf", "sync" => "synctex.gz", "log" if !self.server => "log", _ => return Err("bad kind of result".into()) }; Ok((Value::Null, std::fs::read(self.out(&root, &main).join(format!("{stem}.{e}"))).map_err(say)?)) }
            "clean" => { let _ = std::fs::remove_dir_all(self.out(&root, &tidy(v.s("main")))); val(json!(true)) }
            // --- packages
            "fonts" => { let mut more = self.with.clone(); let own = root.join("fonts"); if !root.as_os_str().is_empty() && own.is_dir() { more.push(own) } val(json!(crate::fonts::families(&more, v.b("anew")))) }
            "packages" => val(json!({ "installed": self.store.installed(), "known": self.store.catalogue().len(), "time": self.store.catalogue_time(), "builtin": engine::builtin().is_some() })),
            "package_search" => { let (p, n) = self.store.search(v.s("text"), v.i("most").unwrap_or(60).clamp(1, 500) as usize); val(json!({ "list": p, "all": n })) }
            "package_owner" => val(json!(self.store.owner(v.s("file")))),
            "package_refresh" => { let s = self.begin(&op); let r = self.store.refresh(&s, &|d, a| tell(&op, &format!("download catalogue {d} {a}"))); self.end(&op); val(json!(r?)) }
            "package_install" => { let s = self.begin(&op); let r = trial::install(&self.store, v.s("name"), v.b("newest"), &self.ways(), &s, &|t| tell(&op, t)); self.end(&op); val(json!(r?)) }
            // The same package once more, from where it came: for one whose files are damaged or old.
            "package_again" => {
                let name = v.s("name"); let i = self.store.installed().into_iter().find(|i| i.name == name).ok_or_else(|| format!("not installed: {name}"))?;
                if i.source == "own" { return Err("a package of your own cannot be fetched again; add its file once more".into()) }
                if self.store.catalogue().is_empty() { let s = self.begin(&op); let r = self.store.refresh(&s, &|d, a| tell(&op, &format!("download catalogue {d} {a}"))); self.end(&op); r?; }
                let s = self.begin(&op); let r = trial::install(&self.store, name, i.source == "network", &self.ways(), &s, &|t| tell(&op, t)); self.end(&op); val(json!(r?))
            }
            // PostScript and EPS files as PDF, to be shown.
            "ps_pdf" => { let d = if bytes.is_empty() { std::fs::read(self.place(&root, v.s("path"))?).map_err(say)? } else { bytes.to_vec() }; let (pdf, trouble) = crate::ps::to_pdf(&d, if self.server { 20 } else { 120 })?; Ok((json!({ "trouble": trouble }), pdf)) }
            "package_try" => { let s = self.begin(&op); let r = self.attempt(v.s("name"), &s, &|t| tell(&op, t)); self.end(&op); val(json!(r?)) }
            "package_remove" => { self.store.remove(v.s("name"))?; val(json!(true)) }
            "package_add" => { let i = self.store.add(v.s("name"), bytes)?; let s = self.begin(&op); let r = self.attempt(&i.name, &s, &|t| tell(&op, t)); self.end(&op); val(json!(r.unwrap_or(i))) }
            "cache" => { let (mut n, mut b) = (0u64, 0u64); sum(&self.cache(), &mut n, &mut b); val(json!({ "files": n, "bytes": b, "path": self.cache() })) }
            "cache_clear" => { let c = self.cache(); if c.exists() { std::fs::remove_dir_all(&c).map_err(say)? } val(json!(true)) }
            _ => Err(format!("unknown method: {method}")),
        }
    }
    fn ways(&self) -> trial::Ways { trial::Ways { cache: Some(self.cache()), temp: self.home.join("tex/try") } }
    fn attempt(&self, name: &str, stop: &Arc<AtomicBool>, tell: &(dyn Fn(&str) + Sync)) -> R<Installed> {
        let mut i = self.store.installed().into_iter().find(|i| i.name == name).ok_or_else(|| format!("not installed: {name}"))?;
        if engine::builtin().is_none() || i.files.is_empty() { return Ok(i) }
        tell(&format!("try {name}"));
        i.trouble = trial::attempt(&self.store, &i, &self.ways(), stop, tell)?.map(|t| t.0).unwrap_or_default(); i.tried = true;
        self.store.tried(name, &i.trouble)?;
        Ok(i)
    }
    /// The texts of the editor that are not saved yet (`unsaved`: [{ path, text }]), in a folder of their own beside the main file.
    fn over(&self, root: &Path, main: &str, v: &Value) -> R<Option<PathBuf>> {
        let d = self.out(root, main).join("over"); let _ = std::fs::remove_dir_all(&d); let Some(l) = v["unsaved"].as_array().filter(|l| !l.is_empty()) else { return Ok(None) };
        let put = |path: &str, b: &[u8]| -> R<()> { let p = d.join(path); std::fs::create_dir_all(p.parent().unwrap_or(&d)).map_err(say)?; std::fs::write(p, b).map_err(say) };
        for x in l { let path = tidy(x.s("path")); self.place(root, &path)?; put(&path, x.s("text").as_bytes())? }
        if !d.join(main).is_file() { put(main, &std::fs::read(self.place(root, main)?).map_err(say)?)? }
        Ok(Some(d))
    }
    pub fn build(&self, root: &Path, v: &Value, stop: &Arc<AtomicBool>, tell: &(dyn Fn(&str) + Sync)) -> R<Report> {
        let main = tidy(v.s("main")); let id = Some(v.s("engine")).filter(|e| !e.is_empty()).unwrap_or(engine::BUILTIN);
        if self.server && id != engine::BUILTIN { return Err("this engine is not offered here".into()) }
        self.place(root, &main)?;
        let mut search = self.store.folders(id == engine::BUILTIN); search.extend(self.with.iter().cloned());
        let builtin = id == engine::BUILTIN;
        let mut job = Job { root: root.into(), out: self.out(root, &main), over: self.over(root, &main, v)?, main, engine: id.into(), search, cache: Some(self.cache()), closed: self.server, places: places(v), offline: v.b("offline"), shell_escape: v.b("shell") && !self.server, seconds: v.i("seconds").unwrap_or(300).clamp(5, if self.server { 300 } else { 3600 }) as u64, halt: false };
        let mut r = build(&job, stop, tell)?;
        // A package the document asks for and nobody has: it is fetched, and the document is typeset again.
        let mut got: Vec<String> = vec![];
        if v["auto"].as_bool().unwrap_or(true) && !job.offline && (r.guarded || !self.server) {
            for _ in 0..12 {
                if r.cancelled { break }
                let Some(f) = r.notes.iter().filter(|n| n.level == "error").find_map(|n| trial::missing_file(&n.text)) else { break };
                if !matches!(f.rsplit('.').next(), Some("sty" | "cls" | "def" | "bst" | "ldf" | "clo" | "cfg")) { break }
                if self.store.catalogue().is_empty() { tell("download catalogue"); if self.store.refresh(stop, &|_, _| {}).is_err() { break } }
                let Some(p) = self.store.owner(&f).filter(|p| !got.contains(&p.name)) else { break };
                tell(&format!("package {}", p.name));
                let done = if builtin { trial::install(&self.store, &p.name, false, &self.ways(), stop, tell).map(|o| (o.package.trouble, o.also)) } else { self.store.install(&p.name, stop, &|d, a| tell(&format!("download {} {d} {a}", p.name))).map(|_| (String::new(), vec![])) };
                let (trouble, also) = match done { Ok(d) => d, Err(_) if stop.load(Relaxed) => { r.cancelled = true; break } Err(e) => { r.notes.push(latexcore::log::Note { level: "warning".into(), text: format!("the package {} could not be installed: {e}", p.name), hint: "package".into(), ..Default::default() }); break } };
                got.push(p.name.clone()); got.extend(also);
                if !trouble.is_empty() { r.notes.push(latexcore::log::Note { level: "warning".into(), text: format!("the package {} does not work with the built-in engine: {trouble}", p.name), hint: "package".into(), ..Default::default() }); break }
                job.search = self.store.folders(builtin); job.search.extend(self.with.iter().cloned());
                r = build(&job, stop, tell)?;
            }
        }
        r.installed = got;
        if self.server && !r.guarded && std::env::var_os("MYOMNIDOCS_ALLOW_UNGUARDED").is_none() { let _ = std::fs::remove_dir_all(&job.out); return Err("this system cannot keep documents inside their folder, so nothing is typeset (see the guide of the server)".into()) }
        Ok(r)
    }
    /// An earlier state of a file, at most one in five minutes unless it is asked for, the last 60.
    fn keep(&self, root: &Path, path: &str, file: &Path, always: bool) {
        if !is_text(path) || !file.is_file() { return }
        let d = self.past(root).join(mark(&tidy(path))); let mut old: Vec<u64> = std::fs::read_dir(&d).into_iter().flatten().flatten().filter_map(|e| e.path().file_stem()?.to_string_lossy().parse().ok()).collect(); old.sort();
        let t = now();
        if !always && old.last().is_some_and(|l| t - l < 300_000) { return }
        let Ok(b) = std::fs::read(file) else { return };
        if old.last().and_then(|l| std::fs::read(d.join(format!("{l}.old"))).ok()).is_some_and(|l| l == b) { return }
        if std::fs::create_dir_all(&d).is_ok() && std::fs::write(d.join(format!("{t}.old")), b).is_ok() { let _ = std::fs::write(d.join(".path"), tidy(path)); for o in old.iter().rev().skip(59) { let _ = std::fs::remove_file(d.join(format!("{o}.old"))); } }
    }
}
/// A document that read files of the server gets nothing back; without the engine's list of what it read only
/// known sentences are passed on.
fn careful(r: &mut Report) {
    if !r.strange.is_empty() || !r.written.is_empty() {
        r.pdf = None; r.sync = None; r.log.clear(); r.ok = false;
        r.notes = vec![latexcore::log::Note { level: "error".into(), text: "the document uses files outside the project, which is not allowed here".into(), hint: "outside".into(), ..Default::default() }];
    } else if !r.deps && !r.cancelled {
        r.pdf = None; r.sync = None; r.log.clear();
        let known = ["Undefined control sequence", "Emergency stop", "Missing ", "Extra ", "Runaway argument", "Paragraph ended", "File ended", "stopped after", "Misplaced", "Too many }", "LaTeX Error: Environment ", "LaTeX Error: File `", "LaTeX Error: \\begin{"];
        for n in &mut r.notes { n.near.clear(); if !known.iter().any(|k| n.text.starts_with(k)) || n.text.len() > 160 { n.text = "the engine stopped here".into() } }
        r.notes.truncate(20);
    }
}
fn places(v: &Value) -> Vec<PathBuf> { v["places"].as_array().map(|p| p.iter().filter_map(|p| p.as_str()).filter(|p| !p.is_empty()).map(PathBuf::from).collect()).unwrap_or_default() }
fn list(root: &Path, d: &Path, o: &mut Vec<Value>) {
    let mut v: Vec<_> = std::fs::read_dir(d).into_iter().flatten().flatten().collect(); v.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    for e in v {
        if o.len() >= MOST { return }
        let n = e.file_name().to_string_lossy().into_owned();
        if n.starts_with('.') || HIDDEN.contains(&n.as_str()) || n.ends_with(".part") { continue }
        let Ok(m) = e.metadata() else { continue };
        let p = e.path(); let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy().replace('\\', "/");
        o.push(json!({ "path": rel, "dir": m.is_dir(), "size": m.len(), "time": time(&p) }));
        if m.is_dir() && rel.matches('/').count() < 8 { list(root, &p, o) }
    }
}
fn sum(d: &Path, n: &mut u64, b: &mut u64) { for e in std::fs::read_dir(d).into_iter().flatten().flatten() { match e.metadata() { Ok(m) if m.is_dir() => sum(&e.path(), n, b), Ok(m) => { *n += 1; *b += m.len() } _ => {} } } }
fn copy(a: &Path, b: &Path) -> R<()> {
    if !a.is_dir() { return std::fs::copy(a, b).map(|_| ()).map_err(say) }
    std::fs::create_dir_all(b).map_err(say)?;
    for e in std::fs::read_dir(a).map_err(say)?.flatten() { copy(&e.path(), &b.join(e.file_name()))? }
    Ok(())
}
/// Unpacks; one folder around everything is left away. → the number of files.
pub fn unzip(d: &[u8], to: &Path, most: u64) -> R<usize> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(d)).map_err(say)?;
    let names: Vec<String> = (0..z.len()).filter_map(|i| z.by_index(i).ok().map(|f| f.name().replace('\\', "/"))).filter(|n| !n.starts_with("__MACOSX") && !n.ends_with('/')).collect();
    let top = names.first().and_then(|n| n.split_once('/')).map(|x| format!("{}/", x.0)).filter(|t| names.iter().all(|n| n.starts_with(t.as_str())) && *t != "bundles/").unwrap_or_default();
    let (mut sum, mut n) = (0, 0);
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(say)?;
        let name = f.name().replace('\\', "/"); let rel = name.strip_prefix(&top).unwrap_or(&name).to_string();
        if !f.is_file() || name.starts_with("__MACOSX") { continue }
        if rel.split('/').any(|p| p == ".." || p.contains(':')) || rel.starts_with('/') { return Err(format!("bad name in the archive: {name}")) }
        if n >= MOST { return Err("too many files in the archive".into()) }
        let p = to.join(tidy(&rel));
        if let Some(d) = p.parent() { std::fs::create_dir_all(d).map_err(say)? }
        let mut b = vec![]; f.by_ref().take(most + 1 - sum).read_to_end(&mut b).map_err(say)?;
        sum += b.len() as u64; if sum > most { return Err("the archive is too large".into()) }
        std::fs::write(p, b).map_err(say)?; n += 1;
    }
    Ok(n)
}
/// Lines with the words in all texts of a project.
fn find(root: &Path, v: &Value) -> Value {
    let (case, whole) = (v.b("case"), v.b("whole")); let q = if case { v.s("text").to_string() } else { v.s("text").to_lowercase() };
    let mut files = vec![]; list(root, root, &mut files); let mut o = vec![];
    if q.is_empty() { return json!([]) }
    for f in files.iter().filter(|f| f["dir"] == false && f["size"].as_u64().unwrap_or(0) < 5 << 20) {
        let p = f["path"].as_str().unwrap_or(""); if !is_text(p) { continue }
        let Ok(b) = std::fs::read(root.join(p)) else { continue }; let t = String::from_utf8_lossy(&b);
        for (n, l) in t.lines().enumerate() {
            let low = if case { l.to_string() } else { l.to_lowercase() }; let mut a = 0;
            while let Some(i) = low[a..].find(&q).map(|i| i + a) {
                a = i + q.len();
                let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
                if whole && !(edge(low[..i].chars().next_back()) && edge(low[a..].chars().next())) { continue }
                let col = low[..i].encode_utf16().count(); let short: String = l.chars().take(400).collect();
                o.push(json!({ "path": p, "line": n + 1, "from": col, "to": col + q.encode_utf16().count(), "text": short }));
                if o.len() >= 2000 { return json!(o) }
            }
        }
    }
    json!(o)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files_of_a_project() {
        let d = tempfile::tempdir().unwrap(); let k = Desk::new(&d.path().join("home"), true); let root = d.path().join("p"); std::fs::create_dir(&root).unwrap();
        let c = |m: &str, v: Value, b: &[u8]| { let mut v = v; v["root"] = json!(root); k.call(m, &v, b, &|_, _| {}) };
        c("write", json!({ "path": "a/main.tex" }), b"one\nTwo two").unwrap();
        c("write", json!({ "path": "a/main.tex" }), b"three two").unwrap();
        c("write", json!({ "path": "a/main.tex" }), b"four two").unwrap();
        let v = c("versions", json!({ "path": "a/main.tex" }), b"").unwrap().0;
        assert_eq!(v.as_array().unwrap().len(), 1, "one in five minutes");
        assert_eq!(c("version", json!({ "path": "a/main.tex", "time": v[0]["time"] }), b"").unwrap().1, b"one\nTwo two");
        assert_eq!(c("find", json!({ "text": "TWO" }), b"").unwrap().0.as_array().unwrap().len(), 1);
        for bad in ["../x.tex", "a/../../x", "C:/x", ""] { assert!(c("write", json!({ "path": bad }), b"").is_err(), "{bad}") }
        c("rename", json!({ "path": "a/main.tex", "to": "b.tex" }), b"").unwrap();
        c("remove", json!({ "path": "b.tex" }), b"").unwrap(); assert!(!root.join("b.tex").exists());
        let r = c("removed", json!({}), b"").unwrap().0;
        assert_eq!(c("restore", json!({ "time": r[0]["time"] }), b"").unwrap().0, "b.tex"); assert!(root.join("b.tex").exists());
        let z = c("zip", json!({}), b"").unwrap().1;
        assert_eq!(unzip(&z, &d.path().join("q"), 1 << 20).unwrap(), 1);
        assert_eq!(c("files", json!({}), b"").unwrap().0.as_array().unwrap().len(), 2);
    }
}
