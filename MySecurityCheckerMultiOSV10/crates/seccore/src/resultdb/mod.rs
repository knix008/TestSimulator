//! The results database: beside the project, every finished check is also kept in a database of the user's
//! choice (a SQLite file unless told otherwise, or MySQL, MariaDB, PostgreSQL, SQL Server), so that results
//! of many projects and computers lie together, can be compared by date and followed over time (trend.rs).
//! What is to be written waits in the program's own database first: a server that is away loses nothing.
pub mod link;
pub mod trend;

use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::{Asset, Finding, Severity, Target};
use crate::scan::database::{Address, Trust};
use crate::store::{score, Store};
use crate::util::{clip, now, computer};
use link::{like, Col, Kind, Link, Row, Val};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use trend::{Defect, Hit, Outcome, Unit, Walk, Word};

/// The form of the tables. A program that knows a smaller number leaves the database alone.
const FORM: i64 = 1;
const PASSWORD: &str = "resultsdb";

const INFO: &[(&str, Col)] = &[("item", Col::Key(60)), ("content", Col::Words(400))];
const SCANS: &[(&str, Col)] = &[("uid", Col::Key(80)), ("project_id", Col::Key(40)), ("project", Col::Words(200)), ("target", Col::Words(400)), ("target_key", Col::Key(40)), ("kind", Col::Key(20)), ("address", Col::Long), ("origin", Col::Key(80)), ("computer", Col::Words(120)), ("options", Col::Long), ("state", Col::Key(20)), ("started", Col::Int), ("ended", Col::Int), ("started_text", Col::Words(30)), ("error", Col::Long), ("notes", Col::Long), ("summary", Col::Long), ("looked", Col::Long), ("score", Col::Int), ("n_critical", Col::Int), ("n_high", Col::Int), ("n_medium", Col::Int), ("n_low", Col::Int), ("n_info", Col::Int), ("saved", Col::Int)];
const FINDINGS: &[(&str, Col)] = &[("scan_uid", Col::Key(80)), ("num", Col::Int), ("rule_id", Col::Key(100)), ("severity", Col::Int), ("severity_text", Col::Key(20)), ("score", Col::Real), ("title", Col::Words(500)), ("title_en", Col::Words(500)), ("location", Col::Words(1000)), ("cwe", Col::Words(20)), ("cve", Col::Words(400)), ("fingerprint", Col::Key(40)), ("kev", Col::Int), ("content", Col::Long)];
const ASSETS: &[(&str, Col)] = &[("scan_uid", Col::Key(80)), ("num", Col::Int), ("kind", Col::Words(40)), ("name", Col::Words(400)), ("version", Col::Words(200)), ("location", Col::Words(1000)), ("detail", Col::Long)];
const WORDS: &[(&str, Col)] = &[("project_id", Col::Key(40)), ("target_key", Col::Key(40)), ("fingerprint", Col::Key(40)), ("judged_at", Col::Int), ("status", Col::Key(20)), ("note", Col::Long)];
const PLANS: &[(&str, Col)] = &[("project_id", Col::Key(40)), ("item", Col::Key(100)), ("content", Col::Long), ("changed", Col::Int)];

// ───────────────────────── which database

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Place {
    pub on: bool,
    pub kind: String,
    /// The SQLite file; empty: beside the program's own data.
    pub file: String,
    pub host: String,
    pub port: u16,
    pub database: String,
    pub user: String,
    pub any_certificate: bool,
    pub ca_file: String,
}
impl Default for Place {
    fn default() -> Place {
        Place { on: true, kind: "sqlite".into(), file: String::new(), host: String::new(), port: 0, database: "security_results".into(), user: String::new(), any_certificate: false, ca_file: String::new() }
    }
}
impl Place {
    pub fn of(e: &Engine) -> Place {
        serde_json::from_value(e.settings()["resultsDb"].clone()).unwrap_or_default()
    }
    /// "sqlite:C:\results.db", "mysql://user@host/name" and the like, as the command line takes it.
    pub fn read(text: &str) -> Result<Place> {
        if let Some(f) = text.strip_prefix("sqlite:") { return Ok(Place { file: std::path::absolute(f.trim_start_matches("//")).map(|p| p.to_string_lossy().into_owned())?, ..Default::default() }) }
        let a = Address::parse(text)?;
        let kind = if text.starts_with("mariadb") { "mariadb" } else { a.engine };
        if Kind::read(kind).is_none() || a.database.is_empty() { return err("address", text) }
        Ok(Place { kind: kind.into(), host: a.host, port: a.port, database: a.database, user: a.user, ..Default::default() })
    }
    fn sqlite(&self) -> bool { self.kind == "sqlite" }
    fn path(&self, e: &Engine) -> PathBuf {
        if self.file.trim().is_empty() { e.dir.join("results.db") } else { PathBuf::from(self.file.trim()) }
    }
    fn port(&self) -> u16 {
        if self.port > 0 { self.port } else { match self.kind.as_str() { "postgres" => 5432, "mssql" => 1433, _ => 3306 } }
    }
    /// Everything as it must be, or what is wrong with it.
    fn checked(mut self, e: &Engine) -> Result<Place> {
        for t in [&mut self.file, &mut self.host, &mut self.database, &mut self.user, &mut self.ca_file] { *t = t.trim().into() }
        if self.sqlite() {
            let p = self.path(e);
            if !p.is_absolute() { return err("db-path", &self.file) }
            let own = p.parent().is_some_and(|d| d == e.dir) && p.file_name().is_some_and(|n| ["security.db", "work.db", "aside.db"].iter().any(|x| n.eq_ignore_ascii_case(x)));
            if own || p.extension().is_some_and(|x| x.eq_ignore_ascii_case("msec")) { return err("db-own", p.display()) }
            if p.is_dir() { return err("db-path", p.display()) }
            if !p.parent().is_some_and(Path::is_dir) { return err("no-folder", p.parent().unwrap_or(&p).display()) }
            return Ok(self);
        }
        if Kind::read(&self.kind).is_none() { return err("data", &self.kind) }
        let fine = |t: &str, more: &str| !t.is_empty() && t.chars().all(|c| c.is_alphanumeric() || more.contains(c));
        if !fine(&self.host, ".-:_") { return err("address", &self.host) }
        if !fine(&self.database, "_-$") && !(cfg!(test) && self.database.starts_with("LOCALDB#")) { return err("db-name", &self.database) }
        Ok(self)
    }
    fn address(&self) -> Address {
        Address { engine: match self.kind.as_str() { "postgres" => "postgres", "mssql" => "mssql", _ => "mysql" }, user: self.user.clone(), host: self.host.clone(), port: self.port(), database: self.database.clone(), tls: false }
    }
    /// Whose password it is: another server or account never gets it.
    fn whose(&self) -> String { format!("{}|{}|{}|{}", self.kind, self.host.to_lowercase(), self.port(), self.user) }
    fn words(&self, e: &Engine) -> String {
        if self.sqlite() { self.path(e).to_string_lossy().into_owned() } else { format!("{}/{}", self.address().place(), self.database) }
    }
    fn link(&self, e: &Engine, password: &str) -> Result<Link> {
        if self.sqlite() { return Link::file(&self.path(e)) }
        Link::server(&self.address(), password, &Trust { any: self.any_certificate, own: self.ca_file.clone() })
    }
    /// Makes the database itself, where the account may.
    fn make(&self, password: &str) -> Result<()> {
        let mut at = self.address();
        let name = std::mem::take(&mut at.database);
        let mut l = Link::server(&at, password, &Trust { any: self.any_certificate, own: self.ca_file.clone() })?;
        l.run(&match l.kind {
            Kind::Postgres => format!("CREATE DATABASE \"{name}\" ENCODING 'UTF8' TEMPLATE template0"),
            Kind::Mssql => format!("CREATE DATABASE [{name}]"),
            _ => format!("CREATE DATABASE `{name}` CHARACTER SET utf8mb4"),
        })
    }
}

// ───────────────────────── the work in the background

#[derive(Default)]
pub struct Keeper {
    /// Something new waits to be written.
    wake: AtomicBool,
    /// One at a time writes.
    turn: Mutex<()>,
    /// The last failure, and when something was last written.
    last: Mutex<(String, i64)>,
    read: Mutex<Option<Cache>>,
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|p| p.into_inner()) }

/// Writes what waits; a server that is away is tried again, less and less often.
pub fn work(e: &Engine, next: &mut Instant, pause: &mut u64) {
    if !(e.results.wake.swap(false, SeqCst) || Instant::now() >= *next) { return }
    *next = Instant::now() + Duration::from_secs(*pause);
    if waiting(&e.store()) == 0 || !Place::of(e).on { return }
    *pause = if drain(e).is_ok() { 30 } else { (*pause * 2).min(600) };
    *next = Instant::now() + Duration::from_secs(*pause);
}

fn waiting(s: &Store) -> i64 {
    s.db.query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get(0)).unwrap_or(0)
}
fn put(s: &Store, op: &str, v: &Value) -> Result<()> {
    s.db.execute("INSERT INTO outbox(op, data) VALUES(?1, ?2)", params![op, v.to_string()])?;
    Ok(())
}
/// Whether results are kept now. While the tutorial shows its example they are not.
fn keeping(e: &Engine) -> bool {
    e.clocked && Place::of(e).on && !crate::project::is_aside(e)
}
/// A result was finished, or changed: it will be written.
pub fn keep(e: &Engine, scan: i64) {
    if !keeping(e) { return }
    let queued = (|| { let s = e.store(); match snapshot(&s, scan)? { Some(v) => put(&s, "scan", &v), None => Ok(()) } })();
    if let Err(x) = queued { lock(&e.results.last).0 = x.to_string() }
    e.results.wake.store(true, SeqCst);
}
/// Somebody judged findings (their numbers in the project).
pub fn judged(e: &Engine, ids: &[i64]) {
    if !keeping(e) { return }
    {
        let s = e.store();
        let project = s.meta("id").unwrap_or_default();
        for id in ids {
            let row = s.db.query_row("SELECT s.kind, s.address, t.fingerprint, t.status, t.note, t.at FROM findings f JOIN scans s ON s.id=f.scan_id JOIN triage t ON t.fingerprint=f.fingerprint AND t.target=s.kind || '|' || s.address WHERE f.id=?1", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, json!({ "mark": r.get::<_, String>(2)?, "status": r.get::<_, String>(3)?, "note": r.get::<_, String>(4)?, "at": r.get::<_, i64>(5)? })))).optional();
            if let Ok(Some((kind, address, mut v))) = row {
                v["project"] = json!(project);
                v["target"] = json!(target_key(&kind, &address, &computer()));
                let _ = put(&s, "word", &v);
            }
        }
    }
    e.results.wake.store(true, SeqCst);
}

/// The same target in every result: its kind and address; "this computer" is another on each computer.
fn target_key(kind: &str, address: &str, computer: &str) -> String {
    use sha2::{Digest, Sha256};
    let own = if kind == "host" { computer } else { "" };
    Sha256::digest(format!("{kind}|{address}|{own}")).iter().take(12).map(|b| format!("{b:02x}")).collect()
}

/// The number of a project that has only a name.
pub fn project_id(name: &str) -> String {
    target_key("project", name, "")
}

/// A result with all that belongs to it. None: it came out of the database, and is there already.
fn snapshot(s: &Store, id: i64) -> Result<Option<Value>> {
    let row = s.scan(id)?;
    if row["state"] != "done" || row["options"]["~stored"].is_string() { return Ok(None) }
    let project = s.meta("id").unwrap_or_default();
    let (kind, address) = (row["kind"].as_str().unwrap_or(""), row["address"].as_str().unwrap_or(""));
    let mut q = s.db.prepare("SELECT fingerprint, status, note, at FROM triage WHERE target=?1")?;
    let words: Vec<Value> = q.query_map([format!("{kind}|{address}")], |r| Ok(json!({ "mark": r.get::<_, String>(0)?, "status": r.get::<_, String>(1)?, "note": r.get::<_, String>(2)?, "at": r.get::<_, i64>(3)? })))?.collect::<rusqlite::Result<_>>()?;
    let computer = computer();
    Ok(Some(json!({ "uid": format!("{project}-{}-{id}", row["started"]), "project": project, "projectName": s.meta("name").unwrap_or_default(), "target": target_key(kind, address, &computer), "computer": computer, "scan": row, "looked": s.looked(id)?, "findings": s.findings(id)?, "assets": s.assets(id)?, "words": words })))
}

/// Connects with the password that belongs to the place.
fn connect(e: &Engine) -> Result<Link> {
    let p = Place::of(e);
    let password = e.vault.get(&e.store(), PASSWORD)?.unwrap_or_default();
    let mut l = p.link(e, &password)?;
    ready(&mut l)?;
    Ok(l)
}
/// The tables are there and of a form we know.
fn ready(l: &mut Link) -> Result<()> {
    let form = |l: &mut Link| l.ask("SELECT content FROM msc_info WHERE item='form'", &[]).ok().and_then(|r| r.first().map(|r| r[0].int()));
    match form(l) {
        Some(n) if n > FORM => return err("db-newer", n),
        Some(_) => return Ok(()),
        None => {}
    }
    for (name, columns, key) in [("msc_info", INFO, "item"), ("msc_scans", SCANS, "uid"), ("msc_findings", FINDINGS, "scan_uid, num"), ("msc_assets", ASSETS, "scan_uid, num"), ("msc_words", WORDS, "project_id, target_key, fingerprint, judged_at"), ("msc_plans", PLANS, "project_id, item")] { l.create(name, columns, key)? }
    // An index is a help, not a need; one that is there already is an error in some databases.
    for (name, on) in [("msc_scans_project", "msc_scans(project_id, started)"), ("msc_findings_mark", "msc_findings(fingerprint)")] { let _ = l.run(&format!("CREATE INDEX {name} ON {on}")); }
    let done = l.exec("INSERT INTO msc_info(item, content) VALUES('form', ?)", &[Val::Text(FORM.to_string())]);
    // Another computer may have been faster.
    if done.is_err() && form(l).is_none() { done?; }
    Ok(())
}

/// Writes everything that waits, in its order.
pub fn drain(e: &Engine) -> Result<usize> {
    let _turn = lock(&e.results.turn);
    let done = (|| {
        let (mut after, mut n, mut bad) = (0i64, 0, None);
        let mut l: Option<Link> = None;
        loop {
            let next = e.store().db.query_row("SELECT n, op, data FROM outbox WHERE n>?1 ORDER BY n LIMIT 1", [after], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).optional()?;
            let Some((at, op, data)) = next else { break };
            after = at;
            if l.is_none() { l = Some(connect(e)?) }
            let v: Value = serde_json::from_str(&data)?;
            match write(l.as_mut().expect("connected"), &op, &v) {
                Ok(()) => { e.store().db.execute("DELETE FROM outbox WHERE n=?1", [at])?; n += 1 }
                // The server answers, but does not take this one: the others need not wait for it.
                Err(x) if x.code == "db-sql" => bad = Some(x),
                Err(x) => return Err(x),
            }
            if e.closing() { break }
        }
        match bad { Some(x) => Err(x), None => Ok(n) }
    })();
    {
        let mut last = lock(&e.results.last);
        match &done { Ok(n) => { last.0.clear(); if *n > 0 { last.1 = now() } } Err(x) => last.0 = x.to_string() }
    }
    e.bus.send(json!({ "type": "changed", "what": "resultsDb" }));
    done
}

fn write(l: &mut Link, op: &str, v: &Value) -> Result<()> {
    let t = |k: &str| v[k].as_str().unwrap_or("").to_string();
    if op == "word" { return l.together(|l| say(l, &t("project"), &t("target"), std::slice::from_ref(v))) }
    let uid = t("uid");
    let words = v["words"].as_array().cloned().unwrap_or_default();
    // Sent once more: only what was said about it can be new.
    if op == "again" && !l.ask("SELECT uid FROM msc_scans WHERE uid=?", &[(&uid).into()])?.is_empty() { return l.together(|l| say(l, &t("project"), &t("target"), &words)) }
    let s = &v["scan"];
    let st = |k: &str| s[k].as_str().unwrap_or("").to_string();
    let found: Vec<Finding> = serde_json::from_value(v["findings"].clone())?;
    let ended = s["ended"].as_i64().unwrap_or(0);
    let mut counts = [0i64; 5];
    // As it was when the check ended: what was judged later belongs to later.
    for f in found.iter().filter(|f| !words.iter().any(|w| w["mark"] == f.fingerprint.as_str() && w["at"].as_i64().unwrap_or(0) <= ended && (matches!(w["status"].as_str(), Some("false" | "accepted")) || (w["status"] == "fixed" && w["at"].as_i64() >= s["started"].as_i64())))) { counts[f.severity as usize] += 1 }
    let origin = if s["notes"].as_array().is_some_and(|n| n.iter().any(|n| n["code"] == "imported")) { format!("import:{}", clip(found.first().map_or("", |f| &f.source), 60)) } else { String::new() };
    let started = s["started"].as_i64().unwrap_or(0);
    let day = chrono::DateTime::from_timestamp_millis(started).map(|d| d.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M:%S").to_string()).unwrap_or_default();
    let row: Row = vec![(&uid).into(), t("project").into(), t("projectName").into(), st("name").into(), t("target").into(), st("kind").into(), st("address").into(), origin.into(), t("computer").into(), s["options"].to_string().into(), st("state").into(), started.into(), ended.into(), day.into(), st("error").into(), s["notes"].to_string().into(), st("summary").into(), v["looked"].to_string().into(), score(&counts).into(), counts[4].into(), counts[3].into(), counts[2].into(), counts[1].into(), counts[0].into(), now().into()];
    let findings: Vec<Row> = found.iter().enumerate().map(|(n, f)| {
        let words = [false, true].map(|en| crate::catalog::words(f, en).title);
        let mut bare = f.clone();
        // Where it stands is told apart from the result (msc_words).
        (bare.id, bare.scan_id, bare.status, bare.note) = (0, 0, String::new(), String::new());
        vec![(&uid).into(), (n as i64 + 1).into(), (&f.rule).into(), (f.severity as i64).into(), f.severity.name().into(), f.score.into(), (&words[0]).into(), (&words[1]).into(), (&f.location).into(), (&f.cwe).into(), f.ids.join(", ").into(), (&f.fingerprint).into(), i64::from(f.kev).into(), serde_json::to_string(&bare).unwrap_or_default().into()]
    }).collect();
    let assets: Vec<Asset> = serde_json::from_value(v["assets"].clone())?;
    let assets: Vec<Row> = assets.iter().enumerate().map(|(n, a)| vec![(&uid).into(), (n as i64 + 1).into(), (&a.kind).into(), (&a.name).into(), (&a.version).into(), (&a.location).into(), (&a.detail).into()]).collect();
    l.together(|l| {
        remove(l, &uid)?;
        l.insert("msc_scans", SCANS, vec![row])?;
        l.insert("msc_findings", FINDINGS, findings)?;
        l.insert("msc_assets", ASSETS, assets)?;
        say(l, &t("project"), &t("target"), &words)
    })
}
fn remove(l: &mut Link, uid: &str) -> Result<()> {
    for sql in ["DELETE FROM msc_findings WHERE scan_uid=?", "DELETE FROM msc_assets WHERE scan_uid=?", "DELETE FROM msc_scans WHERE uid=?"] { l.exec(sql, &[uid.into()])?; }
    Ok(())
}
/// Adds what was said that is not there yet: nothing said earlier is ever changed.
fn say(l: &mut Link, project: &str, target: &str, words: &[Value]) -> Result<()> {
    if words.is_empty() { return Ok(()) }
    let there: HashSet<(String, i64)> = if words.len() > 5 { l.ask("SELECT fingerprint, judged_at FROM msc_words WHERE project_id=? AND target_key=?", &[project.into(), target.into()])? } else {
        let mut all = vec![];
        for w in words { all.extend(l.ask("SELECT fingerprint, judged_at FROM msc_words WHERE project_id=? AND target_key=? AND fingerprint=?", &[project.into(), target.into(), w["mark"].as_str().unwrap_or("").into()])?) }
        all
    }.into_iter().map(|r| (r[0].text(), r[1].int())).collect();
    let mut seen = there;
    let rows = words.iter().filter_map(|w| {
        let (mark, at) = (w["mark"].as_str()?.to_string(), w["at"].as_i64()?);
        seen.insert((mark.clone(), at)).then(|| vec![project.into(), target.into(), mark.into(), at.into(), w["status"].as_str().unwrap_or("open").into(), w["note"].as_str().unwrap_or("").into()])
    }).collect();
    l.insert("msc_words", WORDS, rows)
}

// ───────────────────────── what the page asks

fn text<'a>(a: &'a Value, k: &str) -> &'a str {
    a[k].as_str().unwrap_or("")
}
/// Where results go, whether there is a password, what waits and what went wrong.
pub fn state(e: &Engine) -> Value {
    let p = Place::of(e);
    let (error, saved) = lock(&e.results.last).clone();
    let s = e.store();
    let mut v = json!(p);
    v["place"] = json!(p.words(e));
    v["defaultFile"] = json!(e.dir.join("results.db").to_string_lossy());
    v["hasPassword"] = json!(e.vault.get(&s, PASSWORD).ok().flatten().is_some());
    v["waiting"] = json!(waiting(&s));
    v["error"] = json!(error);
    v["saved"] = json!(saved);
    v
}
fn given(e: &Engine, a: &Value) -> Result<(Place, String)> {
    let p: Place = serde_json::from_value(a["config"].clone())?;
    // The stored password goes along only to the server and account it was entered for.
    let password = match a["password"].as_str() { Some(t) => t.to_string(), None if p.whose() == Place::of(e).whose() => e.vault.get(&e.store(), PASSWORD)?.unwrap_or_default(), None => String::new() };
    Ok((p.checked(e)?, password))
}
pub fn save(e: &Engine, a: &Value) -> Result<Value> {
    let p: Place = serde_json::from_value(a["config"].clone())?;
    // One that is off may be half filled in.
    let p = if p.on { p.checked(e)? } else { p };
    let moved = p.whose() != Place::of(e).whose();
    if let Some(t) = a["password"].as_str() { e.vault.set(&e.store(), PASSWORD, t)? } else if moved { e.vault.set(&e.store(), PASSWORD, "")? }
    e.change_settings(&json!({ "resultsDb": p }))?;
    lock(&e.results.last).0.clear();
    *lock(&e.results.read) = None;
    e.results.wake.store(true, SeqCst);
    Ok(state(e))
}
/// Tries a database that is perhaps not chosen yet. `create`: makes it when it is not there.
pub fn test(e: &Engine, a: &Value) -> Result<Value> {
    let (p, password) = given(e, a)?;
    if p.sqlite() && !p.path(e).exists() { return Ok(json!({ "program": "SQLite", "results": 0, "projects": 0, "fresh": true, "encrypted": false })) }
    if a["create"] == true && !p.sqlite() { p.make(&password)? }
    let mut l = p.link(e, &password)?;
    ready(&mut l)?;
    let n = l.ask("SELECT COUNT(*), COUNT(DISTINCT project_id) FROM msc_scans", &[])?;
    Ok(json!({ "program": l.program, "results": n[0][0].int(), "projects": n[0][1].int(), "fresh": false, "encrypted": l.encrypted }))
}
/// Every finished result of the open project (or those named) that is not there yet; how many are sent.
pub fn send(e: &Engine, ids: Option<Vec<i64>>) -> Result<usize> {
    if !Place::of(e).on { return err("db-off", "") }
    let mut n = 0;
    let all = match ids { Some(l) => l, None => { let mut l = e.store().scan_ids()?; l.sort(); l } };
    for id in all { let s = e.store(); if let Some(v) = snapshot(&s, id)? { put(&s, "again", &v)?; n += 1 } }
    e.results.wake.store(true, SeqCst);
    Ok(n)
}

/// Results written at once into a database that is not the one of the settings (the command line).
pub fn store_in(e: &Engine, place: &Place, password: &str, scans: &[i64]) -> Result<usize> {
    let mut l = place.clone().checked(e)?.link(e, password)?;
    ready(&mut l)?;
    let mut n = 0;
    for id in scans { let v = { let s = e.store(); snapshot(&s, *id)? }; if let Some(v) = v { write(&mut l, "again", &v)?; n += 1 } }
    Ok(n)
}

struct Info { title: String, title_en: String, location: String, kev: bool, score: Option<f64>, at: i64 }
struct Cache {
    /// Place and project.
    of: (String, String),
    results: HashMap<String, (i64, Outcome)>,
    info: HashMap<(Arc<str>, Arc<str>), Info>,
}
/// A target as its last result names it.
#[derive(Clone)]
struct Named { key: Arc<str>, name: String, kind: String, address: String, computer: String, last: i64, results: usize }
struct Read { results: Vec<Outcome>, words: Vec<Word>, targets: Vec<Named>, plans: BTreeMap<String, Value> }

/// Everything stored about a project, results newly read only when they are not known yet.
fn read(e: &Engine, l: &mut Link, project: &str) -> Result<Read> {
    let place = (Place::of(e).words(e), project.to_string());
    let rows = l.ask("SELECT uid, target_key, target, kind, address, origin, computer, started, looked, saved FROM msc_scans WHERE project_id=? AND state='done' ORDER BY started, uid", &[project.into()])?;
    let mut held = lock(&e.results.read);
    if held.as_ref().is_none_or(|c| c.of != place) { *held = Some(Cache { of: place, results: HashMap::new(), info: HashMap::new() }) }
    let c = held.as_mut().expect("just made");
    let mut words_of: HashMap<String, Arc<str>> = HashMap::new();
    let mut one = |t: String| words_of.entry(t).or_insert_with_key(|t| t.as_str().into()).clone();
    let mut targets: Vec<Named> = vec![];
    for r in &rows {
        let key = one(r[1].text());
        let named = Named { key: key.clone(), name: r[2].text(), kind: r[3].text(), address: r[4].text(), computer: r[6].text(), last: r[7].int(), results: 1 };
        match targets.iter_mut().find(|t| t.key == key) { Some(t) => { let n = t.results + 1; *t = named; t.results = n } None => targets.push(named) }
    }
    let missing: Vec<&Row> = rows.iter().filter(|r| c.results.get(&r[0].text()).is_none_or(|x| x.0 != r[9].int())).collect();
    for part in missing.chunks(40) {
        let marks = vec!["?"; part.len()].join(", ");
        let found = l.ask(&format!("SELECT scan_uid, num, rule_id, severity, fingerprint, title, title_en, location, kev, score FROM msc_findings WHERE scan_uid IN ({marks}) ORDER BY scan_uid, num"), &part.iter().map(|r| r[0].clone()).collect::<Vec<_>>())?;
        let mut hits: HashMap<String, Vec<Hit>> = HashMap::new();
        let of: HashMap<String, (Arc<str>, i64)> = part.iter().map(|r| (r[0].text(), (one(r[1].text()), r[7].int()))).collect();
        let mut place_of: HashMap<(String, Arc<str>), usize> = HashMap::new();
        for f in found {
            let uid = f[0].text();
            let Some((target, at)) = of.get(&uid) else { continue };
            let mark = one(f[4].text());
            let severity = f[3].int().clamp(0, 4) as u8;
            let list = hits.entry(uid.clone()).or_default();
            // The same defect at two places is one defect, twice.
            match place_of.get(&(uid.clone(), mark.clone())) {
                Some(i) => { list[*i].n += 1; list[*i].severity = list[*i].severity.max(severity) }
                None => { place_of.insert((uid, mark.clone()), list.len()); list.push(Hit { mark: mark.clone(), rule: one(f[2].text()), severity, n: 1, num: f[1].int() }) }
            }
            let i = c.info.entry((target.clone(), mark)).or_insert_with(|| Info { title: String::new(), title_en: String::new(), location: String::new(), kev: false, score: None, at: -1 });
            if *at > i.at { *i = Info { title: f[5].text(), title_en: f[6].text(), location: f[7].text(), kev: f[8].int() == 1, score: f[9].real(), at: *at } }
        }
        for r in part {
            let looked: HashSet<String> = serde_json::from_str(&r[8].text()).unwrap_or_default();
            let uid = r[0].text();
            let hits = hits.remove(&uid).unwrap_or_default();
            c.results.insert(uid.clone(), (r[9].int(), Outcome { uid: one(uid), target: one(r[1].text()), origin: one(r[5].text()), at: r[7].int(), looked: Arc::new(looked), hits: Arc::new(hits) }));
        }
    }
    let results = rows.iter().filter_map(|r| c.results.get(&r[0].text()).map(|x| x.1.clone())).collect();
    drop(held);
    let words = l.ask("SELECT target_key, fingerprint, judged_at, status, note FROM msc_words WHERE project_id=? ORDER BY judged_at", &[project.into()])?.into_iter().map(|r| Word { target: one(r[0].text()), mark: one(r[1].text()), at: r[2].int(), status: one(r[3].text()), note: r[4].text() }).collect();
    let plans = l.ask("SELECT item, content FROM msc_plans WHERE project_id=?", &[project.into()])?.into_iter().map(|r| (r[0].text(), serde_json::from_str(&r[1].text()).unwrap_or_default())).collect();
    Ok(Read { results, words, targets, plans })
}
impl Read {
    fn hidden(&self, target: &str) -> bool { self.plans.contains_key(&format!("hide:{target}")) }
    /// Only one target, or all that are followed.
    fn only(&mut self, target: &str) {
        let keep: HashSet<Arc<str>> = self.targets.iter().filter(|t| if target.is_empty() { !self.hidden(&t.key) } else { &*t.key == target }).map(|t| t.key.clone()).collect();
        self.results.retain(|r| keep.contains(&r.target));
        self.words.retain(|w| keep.contains(&w.target));
    }
}
fn goal_of(plans: &BTreeMap<String, Value>, target: &str) -> Value {
    plans.get(&format!("goal:{target}")).cloned().unwrap_or(Value::Null)
}
fn plan_name(target: &str, mark: &str) -> String { format!("do:{target}:{mark}") }

/// Projects there are, the open one first, with their targets.
pub fn projects(e: &Engine) -> Result<Value> {
    let mut l = connect(e)?;
    let own = e.store().meta("id").unwrap_or_default();
    let mut all: Vec<Value> = vec![];
    for r in l.ask("SELECT project_id, project, target_key, target, kind, started FROM msc_scans WHERE state='done' ORDER BY started", &[])? {
        let (id, key) = (r[0].text(), r[2].text());
        let i = all.iter().position(|p| p["id"] == id.as_str()).unwrap_or_else(|| { all.push(json!({ "id": id, "targets": [], "results": 0, "first": r[5].int() })); all.len() - 1 });
        let p = &mut all[i];
        p["name"] = json!(r[1].text());
        p["last"] = json!(r[5].int());
        p["results"] = json!(p["results"].as_i64().unwrap_or(0) + 1);
        p["current"] = json!(id == own);
        let list = p["targets"].as_array_mut().expect("a list");
        let t = json!({ "key": key, "name": r[3].text(), "kind": r[4].text() });
        match list.iter_mut().find(|t| t["key"] == key.as_str()) { Some(x) => *x = t, None => list.push(t) }
    }
    all.sort_by_key(|p| (p["current"] != true, -p["last"].as_i64().unwrap_or(0)));
    Ok(json!({ "projects": all, "program": l.program }))
}

fn target_words(t: &Named) -> Value {
    json!({ "key": &*t.key, "name": t.name, "kind": t.kind, "address": t.address, "computer": if t.kind == "host" { t.computer.as_str() } else { "" }, "last": t.last, "results": t.results })
}
fn today() -> String { trend::day(now()).to_string() }

/// The course of a project or of one of its targets.
pub fn course(e: &Engine, a: &Value) -> Result<Value> {
    let mut l = connect(e)?;
    let (project, target) = (text(a, "project"), text(a, "target"));
    let mut r = read(e, &mut l, project)?;
    let (all, plans) = (r.targets.clone(), r.plans.clone());
    let hidden: Vec<bool> = all.iter().map(|t| r.hidden(&t.key)).collect();
    // How each target stands today, whichever is looked at.
    let each: Vec<Value> = {
        let ev = trend::events(&r.results, &r.words);
        let mut before: HashMap<&str, i64> = HashMap::new();
        for x in &r.results { if let Some(t) = all.iter().find(|t| t.key == x.target) { if x.at < t.last { let b = before.entry(&t.key).or_insert(0); *b = (*b).max(x.at) } } }
        let end = trend::until(&ev, i64::MAX);
        let mut counts: HashMap<Arc<str>, [i64; 5]> = HashMap::new();
        for d in end.defects.values().filter(|d| end.open(d)) { counts.entry(d.target.clone()).or_default()[d.severity as usize] += i64::from(d.n) }
        // One walk back for each day a target was last seen would cost too much: only the sums are compared.
        all.iter().zip(&hidden).map(|(t, hidden)| {
            let c = counts.get(&t.key).copied().unwrap_or_default();
            let was = before.get(&*t.key).map(|at| { let only: Vec<trend::Event> = ev.iter().filter(|e| match e { trend::Event::Result(x) => x.target == t.key, trend::Event::Word(x) => x.target == t.key }).cloned().collect(); trend::sum(&trend::until(&only, *at).counts()) });
            let mut v = target_words(t);
            (v["counts"], v["open"], v["score"], v["before"], v["hidden"]) = (trend::named(&c), json!(trend::sum(&c)), json!(score(&c)), json!(was), json!(hidden));
            v
        }).collect()
    };
    r.only(target);
    let ev = trend::events(&r.results, &r.words);
    let (from, to) = (a["from"].as_i64().unwrap_or(0), a["to"].as_i64().unwrap_or(i64::MAX).min(now()));
    let (points, end) = trend::points(&ev, Unit::read(text(a, "unit")), from, to);
    let c = end.counts();
    let done: Vec<i64> = end.defects.values().filter(|d| d.here == trend::Here::Gone).map(|d| (d.ended - d.first).max(0)).collect();
    let open: Vec<&Defect> = end.defects.values().filter(|d| end.open(d) && d.severity > 0).collect();
    let day = today();
    let late = open.iter().filter(|d| plans.get(&plan_name(&d.target, &d.mark)).and_then(|p| p["due"].as_str()).is_some_and(|x| !x.is_empty() && x < day.as_str())).count();
    let mean = |l: &[i64]| if l.is_empty() { Value::Null } else { json!(l.iter().sum::<i64>() / l.len() as i64) };
    let ages: Vec<i64> = open.iter().map(|d| (to - d.first).max(0)).collect();
    Ok(json!({
        "points": points, "targets": each, "goal": goal_of(&plans, target), "results": r.results.iter().filter(|r| r.at >= from && r.at <= to).count(),
        "now": { "counts": trend::named(&c), "open": trend::sum(&c), "score": score(&c), "late": late, "again": open.iter().filter(|d| d.again > 0).count(), "fixed": done.len(), "meanFix": mean(&done), "meanAge": mean(&ages) },
    }))
}

/// A defect as the lists show it.
fn line(d: &Defect, w: &Walk, info: &HashMap<(Arc<str>, Arc<str>), Info>, targets: &[Named], plans: &BTreeMap<String, Value>, en: bool) -> Value {
    let i = info.get(&(d.target.clone(), d.mark.clone()));
    let plan = plans.get(&plan_name(&d.target, &d.mark)).cloned().unwrap_or_default();
    json!({
        "target": &*d.target, "targetName": targets.iter().find(|t| t.key == d.target).map_or("", |t| &t.name), "mark": &*d.mark, "rule": &*d.rule,
        "severity": Severity::ALL[4 - d.severity.min(4) as usize], "count": d.n, "uid": &*d.uid, "num": d.num,
        "title": i.map_or("", |i| if en { &i.title_en } else { &i.title }), "location": i.map_or("", |i| &i.location), "kev": i.is_some_and(|i| i.kev), "score": i.and_then(|i| i.score),
        "first": d.first, "last": d.last, "ended": d.ended, "times": d.times, "again": d.again, "state": w.state(d), "status": w.status(d), "note": w.note(d),
        "owner": plan["owner"].as_str().unwrap_or(""), "due": plan["due"].as_str().unwrap_or(""), "todo": plan["note"].as_str().unwrap_or(""),
    })
}
fn english(e: &Engine, a: &Value) -> bool {
    match a["language"].as_str() { Some(l) => l == "en", None => e.settings()["language"] == "en" }
}
/// More than this is no list for people.
const MOST: usize = 5000;

/// Every defect of a project ever seen, and where each stands at the end of the time looked at.
pub fn defects(e: &Engine, a: &Value) -> Result<Value> {
    let mut l = connect(e)?;
    let mut r = read(e, &mut l, text(a, "project"))?;
    r.only(text(a, "target"));
    let ev = trend::events(&r.results, &r.words);
    let w = trend::until(&ev, a["to"].as_i64().unwrap_or(i64::MAX));
    let mut list: Vec<&Defect> = w.defects.values().filter(|d| d.severity > 0 || a["remarks"] == true).collect();
    list.sort_by(|x, y| w.open(y).cmp(&w.open(x)).then(y.severity.cmp(&x.severity)).then(x.first.cmp(&y.first)).then(x.mark.cmp(&y.mark)));
    let held = lock(&e.results.read);
    let none = HashMap::new();
    let info = held.as_ref().map_or(&none, |c| &c.info);
    let en = english(e, a);
    Ok(json!({ "total": list.len(), "rows": list.iter().take(MOST).map(|d| line(d, &w, info, &r.targets, &r.plans, en)).collect::<Vec<_>>() }))
}

/// Two dates of a project (`old`, `new`: moments), or two results (`oldUid`, `newUid`), beside each other.
pub fn compare(e: &Engine, a: &Value) -> Result<Value> {
    let mut l = connect(e)?;
    let mut r = read(e, &mut l, text(a, "project"))?;
    let (was, is);
    if !text(a, "oldUid").is_empty() {
        let pick = |k: &str| r.results.iter().find(|x| &*x.uid == text(a, k)).cloned().ok_or_else(|| Error::new("no-scan", text(a, k)));
        let (old, mut new) = (pick("oldUid")?, pick("newUid")?);
        // Whatever they are of, one is held against the other.
        (new.target, new.origin) = (old.target.clone(), old.origin.clone());
        let words: Vec<Word> = r.words.iter().filter(|w| w.target == old.target).cloned().collect();
        let (mut one, mut two, mut m) = (Walk::default(), Walk::default(), trend::Moves::default());
        for w in words.iter().filter(|w| w.at <= new.at.max(old.at)) { one.take(&trend::Event::Word(w), &mut m); two.take(&trend::Event::Word(w), &mut m) }
        one.take(&trend::Event::Result(&old), &mut m);
        two.take(&trend::Event::Result(&old), &mut m);
        two.take(&trend::Event::Result(&new), &mut m);
        (was, is) = (one, two);
    } else {
        r.only(text(a, "target"));
        let ev = trend::events(&r.results, &r.words);
        let at = |k: &str| a[k].as_i64().ok_or_else(|| Error::new("data", k));
        (was, is) = (trend::until(&ev, at("old")?), trend::until(&ev, at("new")?));
    }
    let held = lock(&e.results.read);
    let none = HashMap::new();
    let info = held.as_ref().map_or(&none, |c| &c.info);
    let en = english(e, a);
    let mut out = json!({});
    for (k, mut l) in trend::between(&was, &is) {
        l.retain(|d| d.severity > 0 || a["remarks"] == true);
        l.sort_by(|x, y| y.severity.cmp(&x.severity).then(x.first.cmp(&y.first)).then(x.mark.cmp(&y.mark)));
        out[k] = json!({ "total": l.len(), "rows": l.iter().take(MOST).map(|d| line(d, &is, info, &r.targets, &r.plans, en)).collect::<Vec<_>>() });
    }
    let side = |w: &Walk| { let c = w.counts(); json!({ "counts": trend::named(&c), "open": trend::sum(&c), "score": score(&c) }) };
    (out["old"], out["now"]) = (side(&was), side(&is));
    Ok(out)
}

const SORTS: &[(&str, &str)] = &[("started", "started"), ("project", "project"), ("target", "target"), ("kind", "kind"), ("score", "score"), ("computer", "computer"), ("found", "n_critical * 1000000000000 + n_high * 100000000 + n_medium * 10000 + n_low")];
/// Stored results, sorted and looked through by the database.
pub fn list(e: &Engine, a: &Value) -> Result<Value> {
    let mut l = connect(e)?;
    let (mut when, mut v) = (String::from("state='done'"), Vec::<Val>::new());
    for (k, column) in [("project", "project_id"), ("target", "target_key")] { if !text(a, k).is_empty() { when.push_str(&format!(" AND {column}=?")); v.push(text(a, k).into()) } }
    if let Some(n) = a["from"].as_i64() { when.push_str(" AND started>=?"); v.push(n.into()) }
    if let Some(n) = a["to"].as_i64() { when.push_str(" AND started<=?"); v.push(n.into()) }
    for word in text(a, "search").split_whitespace().take(8) {
        when.push_str(" AND (LOWER(project) LIKE ? ESCAPE '!' OR LOWER(target) LIKE ? ESCAPE '!' OR LOWER(address) LIKE ? ESCAPE '!' OR LOWER(computer) LIKE ? ESCAPE '!' OR started_text LIKE ? ESCAPE '!')");
        v.extend(vec![Val::Text(like(word)); 5]);
    }
    let total = l.ask(&format!("SELECT COUNT(*) FROM msc_scans WHERE {when}"), &v)?[0][0].int();
    let sort = SORTS.iter().find(|s| s.0 == text(a, "sort")).unwrap_or(&SORTS[0]).1;
    let down = if a["down"].as_bool().unwrap_or(true) { "DESC" } else { "ASC" };
    let page = l.page(a["limit"].as_u64().unwrap_or(500).clamp(1, 2000) as u32, a["offset"].as_u64().unwrap_or(0) as u32);
    // SQL Server refuses a column named twice in the order.
    let more = if sort == "started" { "uid" } else { "started DESC, uid" };
    let rows = l.ask(&format!("SELECT uid, project_id, project, target, target_key, kind, address, origin, computer, started, ended, score, n_critical, n_high, n_medium, n_low, n_info FROM msc_scans WHERE {when} ORDER BY {sort} {down}, {more}{page}"), &v)?;
    Ok(json!({ "total": total, "rows": rows.into_iter().map(|r| json!({ "uid": r[0].text(), "projectId": r[1].text(), "project": r[2].text(), "name": r[3].text(), "target": r[4].text(), "kind": r[5].text(), "address": r[6].text(), "imported": r[7].text().starts_with("import"), "computer": r[8].text(), "started": r[9].int(), "ended": r[10].int(), "score": r[11].int(), "counts": { "critical": r[12].int(), "high": r[13].int(), "medium": r[14].int(), "low": r[15].int(), "info": r[16].int() } })).collect::<Vec<_>>() }))
}

fn stored(l: &mut Link, uid: &str) -> Result<Vec<Finding>> {
    l.ask("SELECT content FROM msc_findings WHERE scan_uid=? ORDER BY num", &[uid.into()])?.iter().map(|r| Ok(serde_json::from_str(&r[0].text())?)).collect()
}
/// One finding with all its words.
pub fn finding(e: &Engine, a: &Value) -> Result<Value> {
    let mut l = connect(e)?;
    let r = l.ask("SELECT content FROM msc_findings WHERE scan_uid=? AND num=?", &[text(a, "uid").into(), a["num"].as_i64().into()])?;
    let f: Finding = serde_json::from_str(&r.first().ok_or_else(|| Error::new("no-finding", text(a, "uid")))?[0].text())?;
    Ok(crate::report::full(&f, english(e, a)))
}

/// Brings a stored result into the open project; its number there.
pub fn load(e: &Engine, uid: &str) -> Result<i64> {
    let mut l = connect(e)?;
    let r = l.ask("SELECT project_id, target, target_key, kind, address, options, started, ended, notes, summary, looked, computer FROM msc_scans WHERE uid=?", &[uid.into()])?.pop().ok_or_else(|| Error::new("no-scan", uid))?;
    let s = e.store();
    let (kind, address) = (r[3].text(), r[4].text());
    // It is still here, or was brought already.
    for id in s.scan_ids()? {
        let x = s.scan(id)?;
        if x["options"]["~stored"] == uid || (s.meta("id").as_deref() == Some(&r[0].text()) && format!("{}-{}-{id}", r[0].text(), x["started"]) == uid) { return Ok(id) }
    }
    drop(s);
    let found = stored(&mut l, uid)?;
    let assets: Vec<Asset> = l.ask("SELECT kind, name, version, location, detail FROM msc_assets WHERE scan_uid=? ORDER BY num", &[uid.into()])?.into_iter().map(|r| Asset { kind: r[0].text(), name: r[1].text(), version: r[2].text(), location: r[3].text(), detail: r[4].text() }).collect();
    let words = l.ask("SELECT fingerprint, status, note, judged_at FROM msc_words WHERE project_id=? AND target_key=? ORDER BY judged_at", &[r[0].clone(), r[2].clone()])?;
    drop(l);
    let mut s = e.store();
    // Another computer's own check is not one of this computer.
    let elsewhere = kind == "host" && r[11].text() != computer();
    let name = if elsewhere { format!("{} ({})", r[1].text(), r[11].text()) } else { r[1].text() };
    let target = match s.targets()?.into_iter().find(|t| t.kind == kind && t.address == address && (!elsewhere || t.name == name)) {
        Some(t) => t.id,
        None => s.save_target(&Target { name: name.clone(), kind: kind.clone(), address: address.clone(), options: json!({}), ..Default::default() })?,
    };
    let mut options: Value = serde_json::from_str(&r[5].text()).unwrap_or_default();
    if !options.is_object() { options = json!({}) }
    options["~stored"] = json!(uid);
    s.db.execute_batch("BEGIN")?;
    let id = (|| -> Result<i64> {
        s.db.execute("INSERT INTO scans(target_id, name, kind, address, options, state, started, ended, notes, summary, looked) VALUES(?1,?2,?3,?4,?5,'done',?6,?7,?8,?9,?10)", params![target, name, kind, address, options.to_string(), r[6].int(), r[7].int(), r[8].text(), r[9].text(), r[10].text()])?;
        let id = s.db.last_insert_rowid();
        for f in &found { s.add_finding(id, f)?; }
        // What was decided here stays.
        for w in words.iter().rev() { s.db.execute("INSERT OR IGNORE INTO triage(target, fingerprint, status, note, at) VALUES(?1,?2,?3,?4,?5)", params![format!("{kind}|{address}"), w[0].text(), w[1].text(), w[2].text(), w[3].int()])?; }
        Ok(id)
    })();
    s.db.execute_batch(if id.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
    let id = id?;
    s.add_assets(id, &assets)?;
    s.touch();
    drop(s);
    for what in ["targets", "scans"] { e.bus.send(json!({ "type": "changed", "what": what })) }
    Ok(id)
}

/// Deletes results, or everything about a project.
pub fn delete(e: &Engine, a: &Value) -> Result<Value> {
    let mut l = connect(e)?;
    let project = text(a, "project");
    let uids: Vec<String> = if project.is_empty() { a["uids"].as_array().into_iter().flatten().filter_map(|u| u.as_str().map(String::from)).collect() } else { l.ask("SELECT uid FROM msc_scans WHERE project_id=?", &[project.into()])?.iter().map(|r| r[0].text()).collect() };
    l.together(|l| {
        for u in &uids { remove(l, u)? }
        if !project.is_empty() { for t in ["msc_words", "msc_plans"] { l.exec(&format!("DELETE FROM {t} WHERE project_id=?"), &[project.into()])?; } }
        Ok(())
    })?;
    Ok(json!(uids.len()))
}

/// Says where defects stand; in the open project too when they are of it. Returns how it was, for Undo.
pub fn judge(e: &Engine, a: &Value) -> Result<Value> {
    let project = text(a, "project");
    let mut l = connect(e)?;
    let r = read(e, &mut l, project)?;
    let mut said: HashMap<(&str, &str), &Word> = HashMap::new();
    for w in &r.words { said.insert((&w.target, &w.mark), w); }
    let (mut before, mut rows, at) = (vec![], BTreeMap::<String, Vec<Value>>::new(), now());
    for x in a["list"].as_array().into_iter().flatten() {
        let (target, mark, status) = (text(x, "target"), text(x, "mark"), text(x, "status"));
        if !["open", "confirmed", "false", "accepted", "fixed"].contains(&status) { return err("data", status) }
        let old = said.get(&(target, mark));
        before.push(json!({ "target": target, "mark": mark, "status": old.map_or("open", |w| &w.status), "note": old.map_or("", |w| &w.note) }));
        let note = x["note"].as_str().unwrap_or_else(|| old.map_or("", |w| &w.note));
        rows.entry(target.into()).or_default().push(json!({ "mark": mark, "status": status, "note": note, "at": at }));
    }
    l.together(|l| rows.iter().try_for_each(|(t, w)| say(l, project, t, w)))?;
    let s = e.store();
    if s.meta("id").as_deref() == Some(project) {
        let mut places: HashMap<String, String> = HashMap::new();
        for x in s.scans()? { let (k, d) = (text(&x, "kind"), text(&x, "address")); places.insert(target_key(k, d, &computer()), format!("{k}|{d}")); }
        for (t, w) in &rows { if let Some(p) = places.get(t) { for w in w { s.db.execute("INSERT OR REPLACE INTO triage(target, fingerprint, status, note, at) VALUES(?1,?2,?3,?4,?5)", params![p, text(w, "mark"), text(w, "status"), text(w, "note"), at])?; } } }
        s.touch();
        drop(s);
        e.bus.send(json!({ "type": "changed", "what": "scans" }));
    }
    Ok(json!({ "before": before }))
}

/// What is planned: who sees to a defect until when (`list`), a goal, or a target that is not followed.
/// Returns how it was, for Undo.
pub fn plan(e: &Engine, a: &Value) -> Result<Value> {
    let project = text(a, "project");
    if project.is_empty() { return err("data", "project") }
    let day = |t: &str| -> Result<String> { if t.is_empty() || chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d").is_ok() { Ok(t.into()) } else { err("data", t) } };
    let mut items: Vec<(String, Value)> = vec![];
    if let Some(g) = a.get("goal") {
        let v = if g.is_null() { Value::Null } else { json!({ "most": g["most"].as_i64().unwrap_or(0).clamp(0, 1_000_000), "level": Severity::parse(text(g, "level")).unwrap_or(Severity::Low), "due": day(text(g, "due"))? }) };
        items.push((format!("goal:{}", text(a, "target")), v));
    }
    if let Some(h) = a["hidden"].as_bool() { items.push((format!("hide:{}", text(a, "target")), if h { json!({}) } else { Value::Null })) }
    for x in a["list"].as_array().into_iter().flatten() {
        let v = json!({ "owner": clip(text(x, "owner").trim(), 100), "due": day(text(x, "due"))?, "note": clip(text(x, "note").trim(), 2000) });
        items.push((plan_name(text(x, "target"), text(x, "mark")), if ["owner", "due", "note"].iter().all(|k| v[*k] == "") { Value::Null } else { v }));
    }
    let mut l = connect(e)?;
    let mut before = vec![];
    l.together(|l| {
        for (item, v) in &items {
            let old = l.ask("SELECT content FROM msc_plans WHERE project_id=? AND item=?", &[project.into(), item.into()])?;
            before.push(old.first().and_then(|r| serde_json::from_str::<Value>(&r[0].text()).ok()).unwrap_or(Value::Null));
            l.exec("DELETE FROM msc_plans WHERE project_id=? AND item=?", &[project.into(), item.into()])?;
            if !v.is_null() { l.insert("msc_plans", PLANS, vec![vec![project.into(), item.into(), v.to_string().into(), now().into()]])? }
        }
        Ok(())
    })?;
    Ok(json!({ "before": before }))
}

/// Everything the page asks about the results database, by name.
pub fn call(e: &Engine, method: &str, a: &Value) -> Result<Value> {
    Ok(match method {
        "resultsDb" => state(e),
        "resultsDbSave" => save(e, a)?,
        "resultsDbTest" => test(e, a)?,
        "resultsDbSend" => json!(send(e, a["scans"].as_array().map(|l| l.iter().filter_map(Value::as_i64).collect()))?),
        "resultsDbRetry" => { drain(e)?; state(e) }
        "resultsDbProjects" => projects(e)?,
        "resultsDbList" => list(e, a)?,
        "resultsDbTrend" => course(e, a)?,
        "resultsDbDefects" => defects(e, a)?,
        "resultsDbCompare" => compare(e, a)?,
        "resultsDbFinding" => finding(e, a)?,
        "resultsDbJudge" => judge(e, a)?,
        "resultsDbPlan" => plan(e, a)?,
        "resultsDbLoad" => json!({ "scanId": load(e, text(a, "uid"))? }),
        "resultsDbDelete" => delete(e, a)?,
        other => return err("method", other),
    })
}

#[cfg(test)]
mod tests;
