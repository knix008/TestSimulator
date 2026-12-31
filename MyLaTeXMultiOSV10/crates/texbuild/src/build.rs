//! One run: a project folder and its main file become a PDF, with the notes of the engine and SyncTeX data.
//! Everything the engine writes goes into a folder of its own; the project is only read.
use crate::{engine, fonts, guard, index, ps, quiet, say, R};
use latexcore::log::{self, Note};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Deserialize)]
#[serde(default)]
pub struct Job {
    /// The project and the main file in it ("main.tex", "ch/x.tex").
    pub root: PathBuf,
    pub main: String,
    /// tectonic, pdflatex, xelatex, lualatex.
    pub engine: String,
    /// A folder that is looked in before the project: the files as they are in the editor, not saved yet. The main file stands there.
    pub over: Option<PathBuf>,
    /// Where the engine writes; made when it is missing.
    pub out: PathBuf,
    /// Folders with installed packages and fonts.
    pub search: Vec<PathBuf>,
    /// Where the built-in engine keeps what it downloads.
    pub cache: Option<PathBuf>,
    /// A document may read only the project, the packages and the engine's own files (for a server).
    pub closed: bool,
    /// Folders the user named for a TeX system.
    pub places: Vec<PathBuf>,
    pub offline: bool,
    /// Lets the document start programs. Never on a server.
    pub shell_escape: bool,
    pub seconds: u64,
    /// Ends at the first error; else the engine goes on as well as it can.
    pub halt: bool,
}
impl Default for Job { fn default() -> Self { Job { root: PathBuf::new(), main: "main.tex".into(), engine: engine::BUILTIN.into(), over: None, out: PathBuf::new(), search: vec![], cache: None, closed: false, places: vec![], offline: false, shell_escape: false, seconds: 600, halt: false } } }

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub ok: bool,
    /// The PDF, also when there were errors the engine could go on from.
    pub pdf: Option<PathBuf>,
    pub sync: Option<PathBuf>,
    pub notes: Vec<Note>,
    pub log: String,
    /// Files outside the project, the packages and the engine's own store that the document read.
    pub strange: Vec<String>,
    /// Files the document tried to write outside the engine's folder.
    pub written: Vec<String>,
    /// Whether the system keeps the engine from writing elsewhere.
    pub guarded: bool,
    /// Whether the engine said which files it read.
    pub deps: bool,
    pub cancelled: bool,
    pub seconds: f64,
    pub engine: String,
    pub runs: usize,
    /// Packages that were fetched for the document on the way.
    pub installed: Vec<String>,
}

/// What a run says on its way: "run 1", "download x.sty", "bibtex", "index".
pub type Tell<'a> = &'a (dyn Fn(&str) + Sync);

pub fn build(job: &Job, stop: &Arc<AtomicBool>, tell: Tell) -> R<Report> {
    let start = Instant::now();
    let main = latexcore::util::tidy(&job.main);
    if main.is_empty() || main.starts_with('-') || Path::new(&main).is_absolute() { return Err("bad name of the main file".into()) }
    let file = job.over.as_ref().unwrap_or(&job.root).join(&main);
    if !file.is_file() { return Err(format!("no such file: {main}")) }
    let exe = engine::find(&job.engine, &job.places).ok_or_else(|| format!("engine not found: {}", job.engine))?;
    std::fs::create_dir_all(&job.out).map_err(say)?;
    let stem = Path::new(&main).file_stem().unwrap_or_default().to_string_lossy().into_owned();
    // What a run before left must not be taken for the result of this one.
    for e in ["pdf", "synctex.gz", "log"] { let _ = std::fs::remove_file(job.out.join(format!("{stem}.{e}"))); }
    let mut r = Run { job, exe: &exe, file: &file, stem: &stem, stop, tell, end: start + Duration::from_secs(job.seconds.max(5)), said: String::new(), runs: 0, guarded: false, search: job.search.clone() };
    // EPS pictures: the engines take PDF files made of them, from a folder that looks like the project.
    let eps = job.out.join("eps");
    let (pictures, bad) = ps::pictures(&job.root, &eps, tell);
    if pictures > 0 {
        let here = eps.join(Path::new(&main).parent().unwrap_or(Path::new(""))); std::fs::create_dir_all(&here).map_err(say)?;
        let cfg = job.out.join("graphics"); std::fs::create_dir_all(&cfg).map_err(say)?;
        std::fs::write(cfg.join("graphics.cfg"), include_str!("../tex/graphics.cfg")).map_err(say)?;
        r.search.splice(0..0, [cfg, here]);
        r.end += start.elapsed();
    }
    // What is not among the files of the editor is found in the project.
    if job.over.is_some() { r.search.insert(0, job.root.join(Path::new(&main).parent().unwrap_or(Path::new("")))) }
    let done = if job.engine == engine::BUILTIN { r.builtin() } else { r.installed() };
    let mut out = Report { engine: job.engine.clone(), runs: r.runs, guarded: r.guarded, ..Report::default() };
    let said = std::mem::take(&mut r.said); let said_all = said.clone();
    let read = |e: &str| std::fs::read(job.out.join(format!("{stem}.{e}"))).map(|d| String::from_utf8_lossy(&d).into_owned()).unwrap_or_default();
    out.log = read("log");
    out.cancelled = stop.load(Relaxed);
    let fine = match done { Ok(f) => f, Err(e) => { if !out.cancelled { out.notes.push(Note { level: "error".into(), text: e, ..Note::default() }) } false } };
    out.notes.extend(log::parse_in(&out.log, &|n| Some(inside(job, &file, &format!("{n}.tex"))).filter(|f| !f.is_empty())));
    for n in &mut out.notes { n.file = inside(job, &file, &n.file) }
    out.notes.extend(log::parse(&read("blg")).into_iter().filter(|n| n.text.starts_with("BibTeX")));
    for (f, why) in bad { out.notes.push(Note { level: "warning".into(), file: f, text: format!("the picture could not be read: {why}"), hint: "picture".into(), ..Note::default() }) }
    out.notes.extend(outside_log(&said, &main, &out.notes));
    let there = |e: &str| Some(job.out.join(format!("{stem}.{e}"))).filter(|p| p.metadata().is_ok_and(|m| m.len() > 0));
    out.pdf = there("pdf"); out.sync = there("synctex.gz");
    if out.log.is_empty() { out.log = said } else if !said.is_empty() { out.log = format!("{said}\n{}", out.log) }
    if job.engine == engine::BUILTIN { if let Ok(d) = std::fs::read(job.out.join("deps.d")) { out.deps = true; out.strange = strange(&String::from_utf8_lossy(&d), job, &file) } }
    out.written = written(&said_all, job);
    if !out.written.is_empty() { out.notes.insert(0, Note { level: "error".into(), text: format!("the document tried to write a file outside its folder: {}", out.written.join(", ")), hint: "outside".into(), ..Note::default() }) }
    if let (Some(over), Some(sync)) = (&job.over, &out.sync) { back_home(over, &job.root, sync) }
    out.ok = fine && out.pdf.is_some() && !out.notes.iter().any(|n| n.level == "error");
    if !out.ok && !out.cancelled && !out.notes.iter().any(|n| n.level == "error") { out.notes.insert(0, Note { level: "error".into(), text: if out.pdf.is_none() { "no PDF came out; see the log".into() } else { "the engine reported a failure; see the log".into() }, ..Note::default() }) }
    out.seconds = start.elapsed().as_secs_f64();
    Ok(out)
}
/// The places of the pages name the project's files, not the copies they were typeset from.
fn back_home(over: &Path, root: &Path, sync: &Path) {
    use std::io::{Read, Write};
    let mut s = vec![]; let Ok(f) = std::fs::File::open(sync) else { return }; if flate2::read::GzDecoder::new(f).read_to_end(&mut s).is_err() { return }
    let slash = |p: &Path| p.to_string_lossy().replace('\\', "/"); let (from, to) = (slash(over).to_lowercase(), slash(root)); let mut out = Vec::with_capacity(s.len());
    for l in s.split_inclusive(|b| *b == b'\n') { if l.starts_with(b"Input:") { let t = String::from_utf8_lossy(l).replace('\\', "/").replace("/./", "/"); if let Some(i) = t.to_lowercase().find(&from).filter(|i| t.is_char_boundary(*i) && t.is_char_boundary(i + from.len())) { out.extend(format!("{}{to}{}", &t[..i], &t[i + from.len()..]).bytes()); continue } } out.extend(l) }
    let mut z = flate2::write::GzEncoder::new(vec![], flate2::Compression::fast()); if z.write_all(&out).is_ok() { if let Ok(d) = z.finish() { let _ = std::fs::write(sync, d); } }
}
/// A file of a note as the project calls it; "" for files of packages.
fn inside(job: &Job, main: &Path, f: &str) -> String {
    if f.is_empty() { return String::new() }
    let p = Path::new(f); let root = &job.root; let top = job.over.as_ref().unwrap_or(root);
    if p.is_absolute() { return p.strip_prefix(top).or_else(|_| p.strip_prefix(root)).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default() }
    let base = main.parent().and_then(|d| d.strip_prefix(top).ok()).map(|d| d.to_string_lossy().replace('\\', "/")).unwrap_or_default();
    let own = latexcore::util::tidy(&format!("{base}/{f}"));
    if root.join(&own).is_file() || top.join(&own).is_file() { own } else if root.join(f).is_file() { f.into() } else { String::new() }
}
/// Errors of the built-in engine that never reach the log: a missing file, no network.
fn outside_log(said: &str, main: &str, have: &[Note]) -> Vec<Note> {
    let mut out: Vec<Note> = vec![];
    for l in said.lines() {
        let Some(t) = l.trim().strip_prefix("error: ") else { continue };
        let t = t.trim();
        if t.starts_with("halted on") || t.starts_with("the TeX engine had") || t.starts_with("something bad") { continue }
        let mut n = Note { level: "error".into(), text: t.into(), ..Note::default() };
        // main.tex:7: Undefined control sequence
        let mut p = t.splitn(3, ':');
        if let (Some(f), Some(l), Some(m)) = (p.next(), p.next().and_then(|l| l.trim().parse::<usize>().ok()), p.next()) { n.file = if f.is_empty() { main.into() } else { f.replace('\\', "/") }; n.line = l; n.text = m.trim().into() }
        if have.iter().chain(&out).any(|h| h.level == "error" && (h.line == n.line && n.line > 0 || h.text.contains(&n.text) || n.text.contains(h.text.trim_end_matches('.')))) { continue }
        out.push(n);
    }
    out
}
/// The engine says what it writes. What lies in the store of the engine is taken away again: it would be used by others.
fn written(said: &str, job: &Job) -> Vec<String> {
    if job.engine != engine::BUILTIN { return vec![] }
    let flat = |p: &Path| { let mut o = PathBuf::new(); for c in p.components() { match c { std::path::Component::ParentDir => { o.pop(); } std::path::Component::CurDir => {} c => o.push(c) } } o };
    let (out, cache) = (flat(&job.out), job.cache.as_ref().map(|c| flat(c)));
    said.lines().filter_map(|l| l.trim().strip_prefix("note: Writing `")?.rsplit_once("` (").map(|x| x.0)).filter_map(|f| {
        let p = Path::new(f); let p = flat(&if p.is_absolute() { p.to_path_buf() } else { job.root.join(p) });
        if p.starts_with(&out) { return None }
        if cache.as_ref().is_some_and(|c| p.starts_with(c)) { let _ = std::fs::remove_file(&p); }
        Some(p.display().to_string())
    }).collect()
}
fn strange(deps: &str, job: &Job, main: &Path) -> Vec<String> {
    let real = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let homes: Vec<PathBuf> = std::iter::once(&job.root).chain(std::iter::once(&job.out)).chain(&job.search).chain(&job.cache).map(|p| real(p)).chain(fonts::folders().iter().map(|p| real(p))).collect();
    let list = deps.split_once(" : ").map_or("", |x| x.1).replace("\\\r\n", "\n").replace("\\\n", "\n");
    list.lines().map(|l| l.trim().trim_end_matches('\\').trim().replace("\\ ", " ")).filter(|l| !l.is_empty()).filter(|f| { 
        let p = Path::new(f);
        // The engine names what it found by a relative name as if it stood in the folder it writes to.
        let rest = p.strip_prefix(&job.out).ok().map(Path::to_path_buf).or_else(|| (!p.is_absolute()).then(|| p.to_path_buf()));
        let p = match rest {
            None => real(p),
            Some(r) => match main.parent().into_iter().map(Path::to_path_buf).chain([job.out.join("made"), job.out.join("graphics"), job.out.join("eps").join(main.parent().and_then(|d| d.strip_prefix(&job.root).ok()).unwrap_or(Path::new(""))), job.out.clone()]).chain(job.search.iter().cloned()).map(|d| d.join(&r)).find(|p| p.exists()) { Some(p) => real(&p), None => return r.components().any(|c| !matches!(c, std::path::Component::Normal(_))) },
        };
        !homes.iter().any(|h| p.starts_with(h))
    }).collect()
}

struct Run<'a> { job: &'a Job, exe: &'a Path, file: &'a Path, stem: &'a str, stop: &'a Arc<AtomicBool>, tell: Tell<'a>, end: Instant, said: String, runs: usize, guarded: bool, search: Vec<PathBuf> }
impl Run<'_> {
    fn out(&self, e: &str) -> PathBuf { self.job.out.join(format!("{}.{e}", self.stem)) }
    /// Runs a program to its end, unless it is stopped or takes too long. What it prints is kept.
    fn run(&mut self, mut c: std::process::Command) -> R<bool> {
        c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = c.spawn().map_err(say)?;
        let (tx, rx) = mpsc::channel::<String>();
        fn pump(s: impl std::io::Read + Send + 'static, tx: mpsc::Sender<String>) { std::thread::spawn(move || { let mut r = BufReader::new(s); let mut b = vec![]; while r.read_until(b'\n', &mut b).unwrap_or(0) > 0 { if tx.send(String::from_utf8_lossy(&b).trim_end().to_string()).is_err() { break } b.clear() } }); }
        pump(child.stdout.take().unwrap(), tx.clone()); pump(child.stderr.take().unwrap(), tx);
        let mut end = None;
        loop {
            match rx.recv_timeout(Duration::from_millis(40)) {
                Ok(l) => {
                    if let Some(f) = l.strip_prefix("note: downloading ") { (self.tell)(&format!("download {}", f.trim())) } else if l.starts_with("note: Running TeX") || l.starts_with("note: Rerunning TeX") { self.runs += 1; (self.tell)(&format!("run {}", self.runs)) } else if l.starts_with("note: Running BibTeX") { (self.tell)("bibtex") } else if l.starts_with("note: Running xdvipdfmx") { (self.tell)("pdf") }
                    if self.said.len() < 2_000_000 && !l.starts_with("Fontconfig") { self.said.push_str(&l); self.said.push('\n') }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(_) => if end.is_none() { end = child.try_wait().map_err(say)?.map(|s| (s, Instant::now())) },
            }
            // (Something it started may still hold the pipes.)
            if end.as_ref().is_some_and(|e| e.1.elapsed() > Duration::from_secs(2)) { break }
            if self.stop.load(Relaxed) || Instant::now() > self.end {
                let _ = child.kill(); let _ = child.wait();
                return Err(if self.stop.load(Relaxed) { "stopped".into() } else { format!("stopped after {} seconds", self.job.seconds) });
            }
        }
        Ok(child.wait().map_err(say)?.success())
    }
    /// The index when words were marked. → whether it is new.
    fn index(&self, idx: &str, to: &Path) -> bool {
        let new = index::make(idx);
        if new.is_empty() || std::fs::read_to_string(to).is_ok_and(|old| old == new) { return false }
        (self.tell)("index");
        std::fs::write(to, new).is_ok()
    }
    fn font_folders(&self) -> Vec<PathBuf> { self.job.search.iter().cloned().chain([self.job.root.join("fonts")]).filter(|d| d.is_dir()).collect() }
    fn builtin(&mut self) -> R<bool> {
        let made = self.job.out.join("made");
        std::fs::create_dir_all(&made).map_err(say)?;
        // The engine could keep the files a document writes, but then a document could write anywhere. So nothing
        // is kept, and the words of the index come by way of the log.
        std::fs::write(made.join("makeidx.sty"), include_str!("../tex/makeidx.sty")).map_err(say)?;
        std::fs::write(made.join("imakeidx.sty"), include_str!("../tex/imakeidx.sty")).map_err(say)?;
        let ind = made.join(format!("{}.ind", self.stem)); let _ = std::fs::remove_file(&ind);
        let mut fine = false;
        let cache = self.job.cache.clone().unwrap_or_else(|| self.job.out.join("cache"));
        let reads = self.job.closed.then(|| std::iter::once(self.job.root.clone()).chain(self.search.iter().cloned()).collect());
        let g = guard::guard(self.exe, cache.parent().unwrap_or(&cache), &[&self.job.out, &cache], reads);
        self.guarded = g.on;
        // Fonts by their names: the computer's, the program's, those of packages, and a project's own folder "fonts".
        let conf = self.job.out.join("fonts.conf");
        std::fs::write(&conf, fonts::settings(&self.font_folders(), &cache.join("fontconfig"))).map_err(say)?;
        for _ in 0..3 {
            let mut c = g.command();
            c.current_dir(&self.job.root).args(["--chatter", "default", "--color", "never", "-X", "compile", "--synctex", "--keep-logs"]);
            if !self.job.halt { c.args(["-Z", "continue-on-errors"]); }
            c.arg("--outdir").arg(&self.job.out).arg("--makefile-rules").arg(self.job.out.join("deps.d"));
            for s in std::iter::once(&made).chain(&self.search) { let mut a = std::ffi::OsString::from("search-path="); a.push(s); c.arg("-Z").arg(a); }
            if self.job.offline { c.arg("--only-cached"); }
            if self.job.shell_escape { let mut a = std::ffi::OsString::from("shell-escape-cwd="); a.push(&self.job.root); c.arg("-Z").arg(a); }
            c.env("TECTONIC_CACHE_DIR", &cache).env("FONTCONFIG_FILE", &conf);
            c.arg(self.file);
            fine = self.run(c)?;
            // The index has to be read in once more.
            let log = std::fs::read(self.out("log")).map(|d| String::from_utf8_lossy(&d).into_owned()).unwrap_or_default();
            if !log.contains("\n\\indexentry{") { break }
            let idx: String = log::whole(&log).iter().filter(|l| l.starts_with("\\indexentry{")).map(|l| format!("{l}\n")).collect();
            if !self.index(&idx, &ind) { break }
        }
        Ok(fine)
    }
    fn installed(&mut self) -> R<bool> {
        // \include writes into folders of the same name.
        fn folders(from: &Path, to: &Path, deep: usize) { for e in std::fs::read_dir(from).into_iter().flatten().flatten() { let n = e.file_name(); if deep < 4 && e.file_type().is_ok_and(|t| t.is_dir()) && !n.to_string_lossy().starts_with('.') && n != "node_modules" && !to.starts_with(e.path()) { let t = to.join(&n); let _ = std::fs::create_dir_all(&t); folders(&e.path(), &t, deep + 1) } } }
        let home = self.file.parent().unwrap_or(&self.job.root).to_path_buf();
        folders(self.job.over.as_ref().map_or(&home, |_| &self.search[0]), &self.job.out, 0);
        let sep = if cfg!(windows) { ";" } else { ":" };
        let list = |more: &[PathBuf]| { let mut s = String::from("."); for d in more { s += sep; s += &d.to_string_lossy() } s + sep };
        let dirs: Vec<PathBuf> = [home.clone(), self.job.out.clone()].into_iter().chain(self.search.iter().cloned()).collect();
        let paths = list(&dirs);
        let look = |c: &mut std::process::Command| { for k in ["TEXINPUTS", "BIBINPUTS", "BSTINPUTS", "TTFONTS", "OPENTYPEFONTS"] { c.env(k, &paths); } c.env("max_print_line", "1000"); };
        let (mut before, mut did) = (String::new(), false);
        for _ in 0..5 {
            self.runs += 1; (self.tell)(&format!("run {}", self.runs));
            let mut c = quiet(self.exe);
            c.current_dir(&home).args([if self.job.halt { "-halt-on-error" } else { "-interaction=nonstopmode" }, "-file-line-error", "-synctex=1", if self.job.shell_escape { "-shell-escape" } else { "-no-shell-escape" }]);
            let mut a = std::ffi::OsString::from("-output-directory="); a.push(&self.job.out); c.arg(a).arg(self.file.file_name().unwrap());
            look(&mut c);
            let _ = self.run(c)?;
            let base = self.job.out.join(self.stem); let text = |e: &str| std::fs::read(format!("{}.{e}", base.display())).map(|d| String::from_utf8_lossy(&d).into_owned()).unwrap_or_default();
            let mut again = false;
            if !did {
                did = true;
                let bib = if self.out("bcf").is_file() { Some("biber") } else if text("aux").contains("\\bibdata{") { Some("bibtex") } else { None };
                if let Some(tool) = bib { match engine::tool(tool, self.exe) {
                    Some(t) => { (self.tell)("bibtex"); let mut c = quiet(t); c.current_dir(&self.job.out).arg(self.stem); if tool == "biber" { c.arg("--input-directory").arg(&home); } look(&mut c); let _ = self.run(c)?; again = true }
                    None => self.said.push_str(&format!("error: {tool} was not found\n")),
                } }
            }
            let ind = self.out("ind"); again |= self.index(&text("idx"), &ind);
            let now = ["aux", "toc", "lof", "lot", "out"].map(text).concat();
            again |= now != before && (self.runs == 1 && !now.trim().is_empty() && now.contains("\\newlabel") || self.runs > 1) || text("log").contains("Rerun to get") || text("log").contains("Rerun LaTeX");
            before = now;
            if !again { break }
        }
        Ok(self.out("pdf").is_file())
    }
}
