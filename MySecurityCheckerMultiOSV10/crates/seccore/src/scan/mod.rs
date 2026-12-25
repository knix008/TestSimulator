//! Running a scan: one job per scan, its progress, and what every kind of scan needs.
pub mod apidoc;
pub mod capture;
pub mod cloud;
pub mod database;
pub mod dbconf;
pub mod ecosystems;
pub mod host;
pub mod image;
pub mod netconf;
pub mod network;
pub mod policy;
pub mod privacy;
pub mod probes;
pub mod probes_more;
pub mod source;
pub mod tls;
pub mod unix;
pub mod usage;
pub mod watch;
pub mod web;
pub mod web_more;
pub mod webserver;
#[cfg(windows)]
mod windows_more;

use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::{Asset, Confidence, Finding, Target};
use crate::vulndb;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub struct Job {
    pub engine: Arc<Engine>,
    pub id: i64,
    pub target: Target,
    pub lookup: String,
    pub threads: usize,
    /// Rules the project leaves out.
    off: HashSet<String>,
    stop: AtomicBool,
    progress: Mutex<(Value, Option<Instant>)>,
    notes: Mutex<Vec<Value>>,
    found: Mutex<Vec<Finding>>,
    assets: Mutex<Vec<Asset>>,
    looked: Mutex<BTreeSet<String>>,
    /// Places whose programs come from a distribution: it repairs without changing the version number.
    repaired: Mutex<HashMap<String, String>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl Job {
    pub fn cancel(&self) {
        self.stop.store(true, SeqCst);
    }
    pub fn stopped(&self) -> bool {
        self.stop.load(SeqCst)
    }
    /// Ends the work at once when the user stopped it.
    pub fn check(&self) -> Result<()> {
        if self.stopped() { err("stopped", "") } else { Ok(()) }
    }
    /// Where the scan is: a step the page has words for, and how far.
    pub fn step(&self, step: &str, done: usize, total: usize) {
        let mut p = lock(&self.progress);
        let same = p.0["step"] == step;
        p.0 = json!({ "type": "progress", "scanId": self.id, "step": step, "done": done, "total": total, "found": lock(&self.found).len() });
        if same && p.1.is_some_and(|t| t.elapsed() < Duration::from_millis(200)) {
            return;
        }
        p.1 = Some(Instant::now());
        self.engine.bus.send(p.0.clone());
    }
    pub fn progress(&self) -> Value {
        lock(&self.progress).0.clone()
    }
    /// What the owner of the target gave to sign in with: from the vault, or given for this one scan.
    pub fn secret(&self, option: &str) -> Option<String> {
        let own = self.target.text(option);
        if !own.is_empty() { return Some(own.into()) }
        if self.target.id == 0 { return None }
        crate::project::secret(&self.engine, &self.engine.store(), &self.target)
    }
    /// Something the user should know about how complete the result is.
    pub fn note(&self, code: &str, detail: impl ToString) {
        let n = json!({ "code": code, "detail": detail.to_string() });
        let mut l = lock(&self.notes);
        if !l.contains(&n) && l.len() < 100 {
            l.push(n);
        }
    }
    /// Whether the project wants this rule. A test that is there for one rule alone is not even sent.
    pub fn on(&self, rule: &str) -> bool {
        !self.off.contains(rule)
    }
    pub fn add(&self, f: Finding) {
        if self.on(&f.rule) { lock(&self.found).push(f) }
    }
    pub fn add_all(&self, l: Vec<Finding>) {
        lock(&self.found).extend(l.into_iter().filter(|f| self.on(&f.rule)));
    }
    /// A rule that was looked at: without a finding it has passed.
    pub fn looked(&self, rule: &str) {
        if self.on(rule) { lock(&self.looked).insert(rule.into()); }
    }
    pub fn asset(&self, kind: &str, name: impl Into<String>, version: impl Into<String>, location: impl Into<String>, detail: impl Into<String>) {
        lock(&self.assets).push(Asset { kind: kind.into(), name: name.into(), version: version.into(), location: location.into(), detail: detail.into() });
    }
    /// Work shared among threads; the results of those that gave one, in no particular order.
    pub fn pool<T: Send, R: Send>(&self, threads: usize, items: Vec<T>, work: impl Fn(usize, T) -> Option<R> + Sync) -> Vec<R> {
        let (n, queue, out) = (AtomicUsize::new(0), Mutex::new(items.into_iter()), Mutex::new(Vec::new()));
        std::thread::scope(|s| {
            for _ in 0..threads.max(1) {
                s.spawn(|| {
                    while !self.stopped() {
                        let Some(item) = lock(&queue).next() else { return };
                        if let Some(r) = work(n.fetch_add(1, SeqCst), item) {
                            lock(&out).push(r);
                        }
                    }
                });
            }
        });
        out.into_inner().unwrap_or_else(|p| p.into_inner())
    }
    /// NVD allows 5 questions in 30 seconds, 50 with a key: waits for its turn.
    pub fn nvd_turn(&self, key: bool) -> Result<()> {
        static NEXT: Mutex<Option<Instant>> = Mutex::new(None);
        let gap = Duration::from_millis(if key { 650 } else { 6200 });
        let at = {
            let mut n = lock(&NEXT);
            let at = n.unwrap_or_else(Instant::now).max(Instant::now());
            *n = Some(at + gap);
            at
        };
        while Instant::now() < at {
            self.check()?;
            std::thread::sleep(Duration::from_millis(100));
        }
        self.check()
    }
    /// What a service says of itself may name the distribution it comes from.
    pub fn announced(&self, place: &str, banner: &str) {
        static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        let r = R.get_or_init(|| regex::Regex::new(r"(?i)\b(ubuntu|debian|raspbian|red hat|centos|rocky|almalinux|fedora|suse|amazon linux)\b|[+~-](deb)\d+u\d+|\.(el)\d").expect("a fixed pattern"));
        if let Some(c) = r.captures(banner) {
            let by = c.get(1).map(|m| m.as_str()).unwrap_or(if c.get(2).is_some() { "Debian" } else { "Red Hat" });
            lock(&self.repaired).insert(place.into(), by.into());
        }
    }
    /// Another look at what was found so far.
    pub fn reconsider(&self, work: impl FnOnce(&mut [Finding])) {
        work(&mut lock(&self.found));
    }
    /// Programs and services with a version, looked up one after the other.
    pub fn look_up_software(&self, list: &[(String, String, String)], rule: &str) -> Result<()> {
        if !self.on(rule) { return Ok(()) }
        // The parts of one program (Python installs a dozen) are looked up once.
        let mut seen = BTreeSet::new();
        let known: Vec<_> = list.iter().filter(|p| !p.1.is_empty() && vulndb::product(&p.0).is_some_and(|x| seen.insert((x, vulndb::number(&p.0, &p.1), &p.2)))).collect();
        for (n, (name, version, location)) in known.iter().enumerate() {
            self.check()?;
            self.step("software", n, known.len());
            match vulndb::software(self, name, version, location, rule) {
                Ok(mut l) => {
                    if self.lookup != "off" { self.looked(rule) }
                    if let Some(by) = lock(&self.repaired).get(location) {
                        for f in &mut l { f.confidence = Confidence::Low; f.params.insert("backport".into(), by.clone()); }
                    }
                    self.add_all(l);
                }
                Err(e) if e.code == "stopped" => return Err(e),
                Err(e) => self.note("lookup-failed", e),
            }
        }
        Ok(())
    }
    /// The libraries of a project or the packages of a system.
    pub fn look_up_packages(&self, list: &[vulndb::Package], rule: &str) -> Result<()> {
        if !self.on(rule) && !self.on("vuln.malicious") { return Ok(()) }
        match vulndb::packages(self, list, rule) {
            Ok(l) => {
                if self.lookup != "off" && !list.is_empty() {
                    self.looked(rule);
                    self.looked("vuln.malicious");
                }
                self.add_all(l);
            }
            Err(e) if e.code == "stopped" => return Err(e),
            Err(e) => self.note("lookup-failed", e),
        }
        Ok(())
    }
}

/// Checks a target before it is saved or scanned.
pub fn valid(t: &Target) -> Result<()> {
    match t.kind.as_str() {
        "host" => Ok(()),
        "source" => {
            if !std::path::Path::new(&t.address).is_dir() { return err("no-folder", &t.address) }
            Ok(())
        }
        "image" => image::valid(&t.address),
        "network" => {
            let list = network::hosts(&t.address)?;
            if !t.authorized && list.iter().any(|h| !network::private(h)) { return err("not-authorized", &t.address) }
            Ok(())
        }
        // An account in a cloud is never a private network: its owner has to say so.
        "cloud" => {
            cloud::valid(&t.address)?;
            if !t.authorized { return err("not-authorized", &t.address) }
            Ok(())
        }
        "database" => {
            let a = database::Address::parse(&t.address)?;
            if !t.authorized && !network::private(&a.host) { return err("not-authorized", &t.address) }
            Ok(())
        }
        "web" => {
            let u = web::Url::parse(&t.address).ok_or_else(|| Error::new("address", &t.address))?;
            if !t.authorized && !network::private(&u.host) { return err("not-authorized", &t.address) }
            Ok(())
        }
        other => err("data", other),
    }
}

/// Starts a scan in the background; its number.
pub fn start(engine: &Arc<Engine>, target: Target) -> Result<i64> {
    let job = begin(engine, target)?;
    let id = job.id;
    std::thread::spawn(move || run(&job));
    Ok(id)
}
/// Runs a scan and waits for it (the command line).
pub fn run_now(engine: &Arc<Engine>, target: Target) -> Result<i64> {
    let job = begin(engine, target)?;
    run(&job);
    Ok(job.id)
}

fn begin(engine: &Arc<Engine>, mut target: Target) -> Result<Arc<Job>> {
    // The shop to practise on is opened when it is needed; it may have found another free port.
    if target.kind == "web" && !target.address.is_empty() && target.text("practice") == target.address {
        target.address = crate::practice::start(target.flag("practiceFixed", false), engine.settings()["language"] != "en")?;
    }
    valid(&target)?;
    if target.id > 0 && engine.jobs().values().any(|j| j.target.id == target.id) {
        return err("already-running", &target.name);
    }
    let settings = engine.settings();
    let (id, off) = { let s = engine.store(); (s.begin_scan(&target)?, s.rules_off().into_iter().collect::<HashSet<_>>()) };
    let job = Arc::new(Job { engine: engine.clone(), id, lookup: settings["lookup"].as_str().unwrap_or("online").into(), threads: settings["threads"].as_u64().unwrap_or(64).clamp(1, 512) as usize, target, off, stop: AtomicBool::new(false), progress: Mutex::new((json!({}), None)), notes: Mutex::default(), found: Mutex::default(), assets: Mutex::default(), looked: Mutex::default(), repaired: Mutex::default() });
    if !job.off.is_empty() { job.note("rules-off", job.off.len()) }
    let own = if job.target.kind == "database" { "ownPassword" } else { "ownHeaders" };
    if job.target.id > 0 && job.target.flag(own, false) && job.secret(if job.target.kind == "database" { "password" } else { "headers" }).is_none() { job.note("secret-missing", "") }
    engine.jobs().insert(id, job.clone());
    engine.bus.send(json!({ "type": "started", "scanId": id, "name": job.target.name }));
    Ok(job)
}

fn run(job: &Arc<Job>) {
    let work = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match job.target.kind.as_str() {
        "host" => host::scan(job),
        "network" => network::scan(job),
        "web" => web::scan(job),
        "database" => database::scan(job),
        "cloud" => cloud::scan(job),
        "image" => image::scan(job),
        _ => source::scan(job),
    }))
    .unwrap_or_else(|p| err("internal", p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default()));
    let mut found = std::mem::take(&mut *lock(&job.found));
    if let Err(e) = vulndb::enrich(job, &mut found) {
        if e.code != "stopped" { job.note("lookup-failed", e) }
    }
    let (state, error) = match &work {
        Ok(()) if job.stopped() => ("stopped", String::new()),
        Ok(()) => ("done", String::new()),
        Err(e) if e.code == "stopped" => ("stopped", String::new()),
        Err(e) => ("failed", e.to_string()),
    };
    // What was found counts even when the scan ended early.
    let kept = keep(job, found);
    let error = match kept { Err(e) if error.is_empty() => e.to_string(), _ => error };
    let state = if !error.is_empty() { "failed" } else { state };
    let notes = lock(&job.notes).clone();
    let _ = job.engine.store().end_scan(job.id, state, &error, &notes, &lock(&job.looked).iter().cloned().collect::<Vec<_>>());
    if state == "done" && job.target.flag("aiSummary", false) && crate::ai::chosen(&job.engine).is_some() {
        job.step("ai-summary", 0, 0);
        if let Err(e) = crate::ai::summary(&job.engine, job.id) { job.engine.bus.send(json!({ "type": "warning", "text": e.to_string() })) }
    }
    job.engine.jobs().remove(&job.id);
    let summary = job.engine.store().scan(job.id).unwrap_or_default();
    job.engine.bus.send(json!({ "type": "finished", "scanId": job.id, "name": job.target.name, "state": state, "error": error, "counts": summary["counts"], "score": summary["score"] }));
    crate::resultdb::keep(&job.engine, job.id);
    let most = job.engine.settings()["keepScans"].as_i64().unwrap_or(200).max(1);
    let _ = job.engine.store().db.execute("DELETE FROM scans WHERE state!='running' AND id NOT IN (SELECT id FROM scans ORDER BY started DESC, id DESC LIMIT ?1)", [most]);
    let own_file = { let s = job.engine.store(); s.meta("~file").is_some() && !s.foreign() };
    if own_file && job.engine.settings()["autoSave"] == true {
        if let Err(e) = crate::project::save(&job.engine, None) { job.engine.bus.send(json!({ "type": "warning", "text": e.to_string() })) }
    }
}

fn keep(job: &Job, found: Vec<Finding>) -> Result<()> {
    let mut seen = HashSet::new();
    let assets = std::mem::take(&mut *lock(&job.assets));
    let mut store = job.engine.store();
    store.add_assets(job.id, &assets)?;
    store.db.execute_batch("BEGIN")?;
    for mut f in found {
        f.mark();
        if seen.insert((f.fingerprint.clone(), f.location.clone())) {
            store.add_finding(job.id, &f)?;
        }
    }
    store.db.execute_batch("COMMIT")?;
    Ok(())
}
