//! A project: the targets, their results and judgements, and which rules apply, in one .msec file.
//! What is open lives in a working file of the program (work.db), so nothing is lost when the program
//! ends early; saving writes a clean copy, and the file that was there before is kept as an earlier
//! version. A .msec file is a SQLite database marked as ours. It holds no password: the vault of the
//! computer keeps those, tied to the project and to the address they are meant for.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::Target;
use crate::store::{Store, TABLES};
use crate::util::{now, random_id};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const ENDING: &str = "msec";
/// "MSEC" in the head of the file.
const MARK: i64 = 0x4D53_4543;
const FORM: i64 = 1;
/// Earlier versions kept of each project.
const KEPT: usize = 20;

impl Store {
    pub fn meta(&self, key: &str) -> Option<String> {
        self.db.query_row("SELECT value FROM meta WHERE key=?1", [key], |r| r.get(0)).optional().ok()?
    }
    /// An empty value takes the key away. Keys that begin with ~ belong to this computer and are never written to the file.
    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        if value.is_empty() { self.db.execute("DELETE FROM meta WHERE key=?1", [key])?; } else { self.db.execute("INSERT OR REPLACE INTO meta VALUES(?1,?2)", [key, value])?; }
        Ok(())
    }
    /// Something changed that the file does not have yet.
    pub fn touch(&self) {
        let _ = self.set_meta("~dirty", "1");
    }
    pub fn dirty(&self) -> bool {
        self.meta("~dirty").is_some()
    }
    fn words(&self, key: &str) -> Vec<String> {
        self.meta(key).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }
    /// The rules this project leaves out.
    pub fn rules_off(&self) -> Vec<String> {
        self.words("rulesOff")
    }
    /// The standards this project is judged by; none named: all.
    pub fn standards(&self) -> Vec<String> {
        self.words("standards")
    }
    pub fn project(&self) -> Value {
        let t = |k: &str| self.meta(k).unwrap_or_default();
        let n = |k: &str| t(k).parse::<i64>().ok();
        json!({ "id": t("id"), "name": t("name"), "description": t("description"), "created": n("created"), "saved": n("saved"), "file": t("~file"), "dirty": self.dirty(), "foreign": self.foreign(), "recovered": self.meta("~recovered").is_some(), "rulesOff": self.rules_off(), "standards": self.standards(), "sample": t("sample") })
    }
    /// Made elsewhere, and nobody here has said yet that its scheduled checks may run.
    pub fn foreign(&self) -> bool {
        self.meta("~foreign").is_some()
    }
    fn empty(&self) -> Result<()> {
        // What belongs to a scan goes before it.
        for (t, ..) in TABLES.iter().rev() { self.db.execute(&format!("DELETE FROM p.{t}"), [])?; }
        Ok(())
    }
}

/// The name a target's password has in the vault.
fn key(project: &str, id: i64) -> String {
    format!("target-{project}-{id}")
}
/// A password is given only to the address it was entered for: a project file from elsewhere that
/// names the same target with another address gets nothing.
fn bound(t: &Target) -> String {
    format!("{}|{}\0", t.kind, t.address)
}
pub fn secret(e: &Engine, s: &Store, t: &Target) -> Option<String> {
    let all = e.vault.get(s, &key(&s.meta("id")?, t.id)).ok()??;
    all.strip_prefix(&bound(t)).filter(|x| !x.is_empty()).map(String::from)
}
pub fn set_secret(e: &Engine, s: &Store, t: &Target, secret: &str) -> Result<()> {
    let name = key(&s.meta("id").unwrap_or_default(), t.id);
    e.vault.set(s, &name, &if secret.is_empty() { String::new() } else { bound(t) + secret })
}
fn copy_secrets(e: &Engine, s: &Store, from: &str, to: &str) -> Result<()> {
    for t in s.targets()? {
        if let Some(v) = e.vault.get(s, &key(from, t.id))? { e.vault.set(s, &key(to, t.id), &v)? }
    }
    Ok(())
}

/// Where the open project waits while the tutorial shows an example in its place.
fn waiting(e: &Engine) -> PathBuf {
    e.dir.join("aside.db")
}
pub fn is_aside(e: &Engine) -> bool {
    waiting(e).is_file()
}
/// Puts the open project aside as it is, saved or not. One that waits already stays the one to come back.
pub fn aside(e: &Engine) -> Result<Value> {
    idle(e)?;
    let to = waiting(e);
    if !to.is_file() {
        let part = to.with_extension("part");
        let _ = std::fs::remove_file(&part);
        e.store().db.execute("VACUUM p INTO ?1", [part.to_string_lossy()])?;
        std::fs::rename(&part, &to)?;
    }
    Ok(json!(true))
}
/// The project that was put aside is open again, exactly as it was.
pub fn back(e: &Engine) -> Result<Value> {
    idle(e)?;
    let from = waiting(e);
    let s = e.store();
    if from.is_file() {
        s.db.execute("ATTACH ?1 AS src", [from.to_string_lossy()])?;
        let done = (|| -> Result<()> {
            s.db.execute_batch("BEGIN")?;
            s.empty()?;
            for (t, _, columns) in TABLES { s.db.execute(&format!("INSERT INTO p.{t}({columns}) SELECT {columns} FROM src.{t}"), [])?; }
            Ok(())
        })();
        let end = s.db.execute_batch(if done.is_ok() { "COMMIT" } else { "ROLLBACK" });
        s.db.execute_batch("DETACH src")?;
        done?;
        end?;
        std::fs::remove_file(&from)?;
    }
    let v = s.project();
    drop(s);
    tell(e);
    Ok(v)
}

/// Called once when the engine starts: there is always a project, perhaps one without a name.
pub fn ready(e: &Engine) -> Result<()> {
    // The program ended in the middle of the tutorial.
    if is_aside(e) && back(e).is_err() { let _ = std::fs::rename(waiting(e), e.dir.join(format!("aside-{}.damaged", now()))); }
    let s = e.store();
    if s.meta("id").is_none() {
        let id = random_id();
        let old = !s.targets()?.is_empty() || !s.scans()?.is_empty();
        s.set_meta("id", &id)?;
        s.set_meta("created", &now().to_string())?;
        // Kept in the program's own database before there were projects: so were the passwords.
        for t in s.targets()? {
            let was = format!("target-{}", t.id);
            if let Some(v) = e.vault.get(&s, &was)? { set_secret(e, &s, &t, &v)?; e.vault.set(&s, &was, "")? }
        }
        if old { s.touch() }
    } else if s.dirty() { s.set_meta("~recovered", "1")? }
    Ok(())
}

fn idle(e: &Engine) -> Result<()> {
    if e.jobs().is_empty() { Ok(()) } else { err("project-busy", "") }
}
fn clean(s: &Store, discard: bool) -> Result<()> {
    if s.dirty() && !discard { err("unsaved", s.meta("name").unwrap_or_default()) } else { Ok(()) }
}
fn list(v: &Value) -> Vec<String> {
    let mut l: Vec<String> = v.as_array().into_iter().flatten().filter_map(Value::as_str).filter(|t| t.len() < 100).take(5000).map(String::from).collect();
    l.sort();
    l.dedup();
    l
}
/// Name, description, rules and standards, as far as they are given.
fn put(s: &Store, a: &Value) -> Result<()> {
    for k in ["name", "description"] { if let Some(t) = a[k].as_str() { s.set_meta(k, crate::util::clip(t.trim(), if k == "name" { 200 } else { 10_000 }).as_str())? } }
    for k in ["rulesOff", "standards"] { if a[k].is_array() { s.set_meta(k, &json!(list(&a[k])).to_string())? } }
    Ok(())
}

/// A new, empty project. With a file it is saved there at once.
pub fn create(e: &Engine, a: &Value) -> Result<Value> {
    idle(e)?;
    let settings = e.settings();
    let file = a["file"].as_str().filter(|f| !f.is_empty()).map(place).transpose()?;
    if let Some(f) = &file {
        ours(f)?;
        if f.exists() && a["replace"] != true { return err("project-exists", f.display()) }
    }
    {
        let s = e.store();
        clean(&s, a["discard"] == true)?;
        s.db.execute_batch("BEGIN")?;
        let made = s.empty().and_then(|_| s.set_meta("id", &random_id())).and_then(|_| s.set_meta("created", &now().to_string())).and_then(|_| put(&s, &settings)).and_then(|_| put(&s, a));
        s.db.execute_batch(if made.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        made?;
    }
    if let Some(f) = file { save(e, Some(&f.to_string_lossy()))?; }
    tell(e);
    Ok(e.store().project())
}
/// Returns what it was before, for Undo.
pub fn edit(e: &Engine, a: &Value) -> Result<Value> {
    let s = e.store();
    let was = s.project();
    put(&s, a)?;
    if s.project() != was { s.touch() }
    drop(s);
    tell(e);
    Ok(json!({ "before": was }))
}
fn tell(e: &Engine) {
    for what in ["project", "targets", "scans"] { e.bus.send(json!({ "type": "changed", "what": what })) }
}

// ── the file ──

/// A full path with our ending in a folder that is there.
fn place(file: &str) -> Result<PathBuf> {
    let mut p = PathBuf::from(file.trim());
    if !p.is_absolute() || p.file_name().is_none() { return err("project-place", file) }
    if !p.extension().is_some_and(|x| x.eq_ignore_ascii_case(ENDING)) { p.as_mut_os_string().push(format!(".{ENDING}")) }
    if !p.parent().is_some_and(Path::is_dir) { return err("no-folder", p.parent().map(|d| d.display().to_string()).unwrap_or_default()) }
    Ok(p)
}
/// Where a new project of this name could go: beside the last one, else among the user's documents.
/// The name is one that is not taken yet.
pub fn propose(e: &Engine, name: &str) -> Result<String> {
    let s = e.store();
    let last = s.meta("~file").into_iter().chain(recent(&s)?.iter().filter_map(|r| r["file"].as_str().map(String::from))).find_map(|f| Path::new(&f).parent().filter(|d| d.is_dir()).map(Path::to_path_buf));
    let home = ["USERPROFILE", "HOME"].iter().filter_map(std::env::var_os).map(PathBuf::from).find(|d| d.is_dir());
    let at = last.or_else(|| home.map(|h| Some(h.join("Documents")).filter(|d| d.is_dir()).unwrap_or(h))).unwrap_or_else(|| e.dir.clone());
    let clean: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '-' } else { c }).take(80).collect();
    let clean = match clean.trim().trim_end_matches('.') { "" => "project", n => n }.to_string();
    let file = |n: usize| at.join(if n < 2 { format!("{clean}.{ENDING}") } else { format!("{clean} {n}.{ENDING}") });
    Ok((1..1000).map(file).find(|f| !f.exists()).unwrap_or_else(|| file(1)).to_string_lossy().into_owned())
}
/// Nothing but a project is ever written over.
fn ours(p: &Path) -> Result<()> {
    if p.exists() { look(p).map(|_| ()).map_err(|_| Error::new("not-project", p.display())) } else { Ok(()) }
}
/// Opens a project file to read, when it is one.
fn look(p: &Path) -> Result<Connection> {
    let bad = |e: rusqlite::Error| Error::new("not-project", e);
    let db = Connection::open_with_flags(p, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(bad)?;
    let number = |q: &str| db.query_row(q, [], |r| r.get::<_, i64>(0));
    if number("PRAGMA application_id").map_err(bad)? != MARK { return err("not-project", p.display()) }
    if number("PRAGMA user_version").map_err(bad)? > FORM { return err("project-newer", p.display()) }
    Ok(db)
}
fn same(a: &str, b: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    real(Path::new(a)) == real(b)
}
fn hash(p: &Path) -> Result<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut std::fs::File::open(p)?, &mut h)?;
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
fn remember(s: &Store, p: &Path, hash: &str) -> Result<()> {
    s.db.execute("INSERT OR REPLACE INTO recent(file, id, name, at, hash, hidden) VALUES(?1,?2,?3,?4,?5,0)", params![p.to_string_lossy(), s.meta("id"), s.meta("name").unwrap_or_default(), now(), hash])?;
    Ok(())
}
pub fn recent(s: &Store) -> Result<Vec<Value>> {
    let mut q = s.db.prepare("SELECT file, name, at FROM recent WHERE hidden=0 ORDER BY at DESC LIMIT 20")?;
    let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows.into_iter().map(|(f, n, at)| json!({ "file": f, "name": n, "at": at, "there": Path::new(&f).is_file() })).collect())
}
pub fn forget(e: &Engine, file: &str) -> Result<()> {
    e.store().db.execute("UPDATE recent SET hidden=1 WHERE file=?1", [file])?;
    tell(e);
    Ok(())
}
fn folder(e: &Engine, id: &str) -> PathBuf {
    // An id comes from a file: only what random_id() makes becomes part of a path.
    e.dir.join("backups").join(if !id.is_empty() && id.len() < 65 && id.chars().all(|c| c.is_ascii_hexdigit()) { id } else { "other" })
}

/// Writes the project to its file, or to another one: that is then a project of its own.
pub fn save(e: &Engine, file: Option<&str>) -> Result<Value> {
    let s = e.store();
    let now_at = s.meta("~file");
    let p = match file.filter(|f| !f.is_empty()).or(now_at.as_deref()) { Some(f) => place(f)?, None => return err("no-file", "") };
    ours(&p)?;
    let old = s.meta("id").unwrap_or_default();
    let apart = now_at.as_deref().is_some_and(|f| !same(f, &p));
    let id = if apart { random_id() } else { old.clone() };
    if apart { copy_secrets(e, &s, &old, &id)?; s.set_meta("id", &id)? }
    let (name, saved) = (s.meta("name"), s.meta("saved"));
    if name.is_none() { s.set_meta("name", &p.file_stem().unwrap_or_default().to_string_lossy())? }
    s.set_meta("saved", &now().to_string())?;
    if let Err(x) = write(e, &s, &p) {
        s.set_meta("id", &old)?;
        s.set_meta("name", &name.unwrap_or_default())?;
        s.set_meta("saved", &saved.unwrap_or_default())?;
        return Err(x);
    }
    for k in ["~dirty", "~recovered"] { s.set_meta(k, "")? }
    s.set_meta("~file", &p.to_string_lossy())?;
    if !s.foreign() { remember(&s, &p, &hash(&p)?)? }
    let v = s.project();
    drop(s);
    e.bus.send(json!({ "type": "changed", "what": "project" }));
    Ok(v)
}
/// The new file is complete before it takes the place of the old one.
fn write(e: &Engine, s: &Store, p: &Path) -> Result<()> {
    let part = p.with_file_name(format!(".{}-{}.part", p.file_stem().unwrap_or_default().to_string_lossy(), &random_id()[..8]));
    let made = (|| -> Result<()> {
        s.db.execute("VACUUM p INTO ?1", [part.to_string_lossy()])?;
        let db = Connection::open(&part)?;
        db.execute_batch(&format!("PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM meta WHERE key LIKE '~%'; UPDATE scans SET state='stopped', ended={} WHERE state='running'; PRAGMA application_id={MARK}; PRAGMA user_version={FORM};", now()))?;
        // Rows taken out leave no trace (secure_delete).
        db.close().map_err(|(_, x)| x)?;
        std::fs::File::options().write(true).open(&part)?.sync_all()?;
        if p.exists() {
            let id = look(p)?.query_row("SELECT value FROM meta WHERE key='id'", [], |r| r.get::<_, String>(0)).unwrap_or_default();
            let to = folder(e, &id);
            std::fs::create_dir_all(&to)?;
            std::fs::copy(p, to.join(format!("{}.{ENDING}", now())))?;
            let mut all = kept(&to);
            while all.len() > KEPT { let _ = std::fs::remove_file(to.join(format!("{}.{ENDING}", all.remove(0)))); }
        }
        std::fs::rename(&part, p)?;
        Ok(())
    })();
    if made.is_err() { let _ = std::fs::remove_file(&part); }
    made
}
/// When the earlier versions were put aside, oldest first.
fn kept(at: &Path) -> Vec<i64> {
    let mut l: Vec<i64> = std::fs::read_dir(at).into_iter().flatten().flatten().filter_map(|f| f.file_name().to_str()?.strip_suffix(&format!(".{ENDING}"))?.parse().ok()).collect();
    l.sort();
    l
}
pub fn versions(e: &Engine) -> Result<Value> {
    let at = folder(e, &e.store().meta("id").unwrap_or_default());
    Ok(kept(&at).into_iter().rev().filter_map(|t| {
        let p = at.join(format!("{t}.{ENDING}"));
        let db = look(&p).ok()?;
        let n = |q: &str| db.query_row(q, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
        Some(json!({ "at": t, "size": p.metadata().map(|m| m.len()).unwrap_or(0), "targets": n("SELECT COUNT(*) FROM targets"), "scans": n("SELECT COUNT(*) FROM scans") }))
    }).collect())
}

pub fn open(e: &Engine, file: &str, discard: bool) -> Result<Value> {
    idle(e)?;
    let p = place(file)?;
    if !p.is_file() { return err("no-project-file", p.display()) }
    let settings = e.settings();
    let s = e.store();
    clean(&s, discard)?;
    let h = load(e, &s, &p)?;
    s.set_meta("~file", &p.to_string_lossy())?;
    // Known when these very bytes were written, opened or trusted here before.
    let known: bool = s.db.query_row("SELECT EXISTS(SELECT 1 FROM recent WHERE hash=?1)", [&h], |r| r.get(0))?;
    if known || !crate::update::by_itself(&settings, &s.targets()?) { remember(&s, &p, &h)? } else { s.set_meta("~foreign", "1")?; }
    let v = s.project();
    drop(s);
    tell(e);
    Ok(v)
}
/// The user knows where the project comes from: its scheduled checks may run.
pub fn trust(e: &Engine) -> Result<Value> {
    let s = e.store();
    s.set_meta("~foreign", "")?;
    if let Some(f) = s.meta("~file").map(PathBuf::from).filter(|f| f.is_file()) { remember(&s, &f, &hash(&f)?)? }
    let v = s.project();
    drop(s);
    tell(e);
    Ok(v)
}
/// An earlier version becomes the open project; the file changes only when it is saved.
pub fn restore(e: &Engine, at: i64) -> Result<Value> {
    idle(e)?;
    let s = e.store();
    let (id, file, foreign) = (s.meta("id").unwrap_or_default(), s.meta("~file"), s.foreign());
    let p = folder(e, &id).join(format!("{at}.{ENDING}"));
    if !p.is_file() { return err("no-project-file", at) }
    load(e, &s, &p)?;
    s.set_meta("~file", &file.unwrap_or_default())?;
    if foreign { s.set_meta("~foreign", "1")? }
    s.touch();
    let v = s.project();
    drop(s);
    tell(e);
    Ok(v)
}
/// Back to what the file holds.
pub fn revert(e: &Engine) -> Result<Value> {
    let f = e.store().meta("~file");
    match f { Some(f) => open(e, &f, true), None => create(e, &json!({ "discard": true })) }
}

/// Takes in a project file. It may come from anywhere: a copy is examined first, only rows are taken
/// from it, and they are read once before the old ones are let go. Returns the hash of the file.
fn load(e: &Engine, s: &Store, p: &Path) -> Result<String> {
    let copy = e.dir.join(format!("open-{}.tmp", random_id()));
    std::fs::copy(p, &copy)?;
    let done = (|| {
        let hash = hash(&copy)?;
        examine(&copy)?;
        s.db.execute("ATTACH ?1 AS src", [copy.to_string_lossy()])?;
        let taken = (|| -> Result<()> {
            s.db.execute_batch("BEGIN")?;
            s.empty()?;
            for (t, _, columns) in TABLES {
                s.db.execute(&format!("INSERT INTO p.{t}({columns}) SELECT {columns} FROM src.{t} {}", if *t == "meta" { "WHERE key NOT LIKE '~%'" } else { "" }), [])?;
            }
            s.close_unfinished()?;
            if s.meta("id").is_none() { s.set_meta("id", &random_id())? }
            s.set_meta("~dirty", "")?;
            // Everything can be read again.
            s.targets()?;
            for id in s.scan_ids()? { s.scan(id)?; s.findings(id)?; s.assets(id)?; s.looked(id)?; }
            Ok(())
        })();
        let end = s.db.execute_batch(if taken.is_ok() { "COMMIT" } else { "ROLLBACK" });
        s.db.execute_batch("DETACH src")?;
        taken.map_err(|x| Error::new("project-damaged", x.detail))?;
        end?;
        Ok(hash)
    })();
    let _ = std::fs::remove_file(&copy);
    done
}
fn examine(p: &Path) -> Result<()> {
    let db = look(p)?;
    let bad = |x: rusqlite::Error| Error::new("project-damaged", x);
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA cell_size_check=ON;").map_err(bad)?;
    let said: String = db.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).map_err(bad)?;
    if said != "ok" { return err("project-damaged", said) }
    let mut q = db.prepare("SELECT type, name FROM sqlite_master").map_err(bad)?;
    for row in q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(bad)? {
        let (kind, name) = row.map_err(bad)?;
        if !(kind == "index" || kind == "table" && TABLES.iter().any(|t| t.0 == name)) { return err("project-damaged", format!("{kind} {name}")) }
    }
    for (t, ..) in TABLES {
        // Columns that are worked out when read are none of ours.
        let odd: i64 = db.query_row("SELECT COUNT(*) FROM pragma_table_xinfo(?1) WHERE hidden<>0", [t], |r| r.get(0)).map_err(bad)?;
        if odd > 0 { return err("project-damaged", t) }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;
    use std::sync::Arc;

    struct Bench { dir: tempfile::TempDir, e: Arc<Engine> }
    fn bench() -> Bench {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(&dir.path().join("data"), false, false).unwrap();
        Bench { dir, e }
    }
    impl Bench {
        fn ask(&self, method: &str, a: Value) -> Result<Value> { call(&self.e, method, &a) }
        fn file(&self, n: &str) -> String { self.dir.path().join(n).to_string_lossy().into_owned() }
        fn project(&self) -> Value { self.e.store().project() }
        fn target(&self, address: &str, hours: i64) -> i64 { self.ask("saveTarget", json!({ "target": { "name": "t", "kind": "web", "address": address, "authorized": true, "options": { "headers": "Cookie: a=1" }, "everyHours": hours } })).unwrap()["id"].as_i64().unwrap() }
    }

    #[test]
    fn a_project_is_saved_opened_and_brought_back() {
        let b = bench();
        assert!(b.project()["file"] == "" && b.project()["dirty"] == false);
        assert_eq!(b.ask("projectSave", json!({})).unwrap_err().code, "no-file");
        let f = b.file("one.msec");
        b.ask("projectNew", json!({ "name": "One", "description": "d", "rulesOff": ["web.csp"], "standards": ["isms-p"], "file": f })).unwrap();
        let p = b.project();
        assert!(p["name"] == "One" && p["rulesOff"] == json!(["web.csp"]) && p["standards"] == json!(["isms-p"]) && p["dirty"] == false && p["file"] == f.as_str());
        let id = b.target("https://a.test/", 0);
        assert!(b.project()["dirty"] == true);
        assert_eq!(b.ask("projectNew", json!({})).unwrap_err().code, "unsaved");
        b.ask("projectSave", json!({})).unwrap();
        // No password and nothing of this computer goes into the file.
        let raw = std::fs::read(&f).unwrap();
        for w in ["Cookie: a=1", "~file", "~dirty"] { assert!(!raw.windows(w.len()).any(|x| x == w.as_bytes()), "{w}") }
        b.ask("projectNew", json!({ "name": "Two" })).unwrap();
        assert!(b.e.store().targets().unwrap().is_empty());
        b.ask("projectOpen", json!({ "file": f })).unwrap();
        let t = b.e.store().target(id).unwrap();
        assert_eq!(secret(&b.e, &b.e.store(), &t).as_deref(), Some("Cookie: a=1"));
        // The version before the target was there.
        let l = b.ask("projectVersions", json!({})).unwrap();
        assert!(l.as_array().unwrap().len() == 1 && l[0]["targets"] == 0);
        b.ask("projectRestore", json!({ "at": l[0]["at"] })).unwrap();
        assert!(b.e.store().targets().unwrap().is_empty() && b.project()["dirty"] == true);
        b.ask("projectRevert", json!({})).unwrap();
        assert_eq!(b.e.store().targets().unwrap().len(), 1);
        // Under another name it is another project, with its own passwords.
        let g = b.file("copy");
        b.ask("projectSave", json!({ "file": g })).unwrap();
        assert!(b.project()["id"] != p["id"] && b.project()["file"] == b.file("copy.msec").as_str());
        assert!(secret(&b.e, &b.e.store(), &t).is_some());
        let names: Vec<String> = b.ask("state", json!({})).unwrap()["recent"].as_array().unwrap().iter().map(|r| r["file"].as_str().unwrap().into()).collect();
        assert!(names.contains(&f) && names.contains(&b.file("copy.msec")));
        b.e.close();
    }
    #[test]
    fn a_place_is_proposed_and_no_project_is_replaced_unasked() {
        let b = bench();
        let f = b.file("shop.msec");
        b.ask("projectNew", json!({ "name": "Shop", "file": f })).unwrap();
        let place = |n: &str| b.ask("projectPlace", json!({ "name": n })).unwrap().as_str().unwrap().to_string();
        assert_eq!(place("other"), b.file("other.msec"));
        assert_eq!(place("shop"), b.file("shop 2.msec"));
        assert_eq!(place("a/b:c"), b.file("a-b-c.msec"));
        assert_eq!(place(".."), b.file("project.msec"));
        assert_eq!(b.ask("projectNew", json!({ "name": "New", "file": f })).unwrap_err().code, "project-exists");
        assert_eq!(b.project()["name"], "Shop");
        b.ask("projectNew", json!({ "name": "New", "file": f, "replace": true })).unwrap();
        assert_eq!(b.project()["name"], "New");
        b.e.close();
    }
    #[test]
    fn work_not_saved_is_there_after_a_restart() {
        let b = bench();
        b.target("https://a.test/", 0);
        let dir = b.dir.path().join("data");
        b.e.close();
        drop(b.e);
        let e = Engine::open(&dir, false, false).unwrap();
        let p = e.store().project();
        assert!(p["dirty"] == true && p["recovered"] == true && e.store().targets().unwrap().len() == 1);
        e.close();
    }
    #[test]
    fn a_project_put_aside_comes_back_as_it_was_even_after_a_restart() {
        let b = bench();
        let f = b.file("mine.msec");
        b.ask("projectNew", json!({ "name": "Mine", "file": f })).unwrap();
        let id = b.target("https://a.test/", 0);
        let was = b.project();
        assert!(was["dirty"] == true);
        for restart in [false, true] {
            b.ask("projectAside", json!({})).unwrap();
            assert_eq!(b.ask("state", json!({})).unwrap()["aside"], true);
            b.ask("sampleOpen", json!({ "id": "python-shop", "discard": true })).unwrap();
            // Asked twice, the first one is still the one to come back.
            b.ask("projectAside", json!({})).unwrap();
            assert!(b.project()["sample"] == "python-shop" && b.project()["file"] == "");
            if restart { break }
            b.ask("projectBack", json!({})).unwrap();
            assert_eq!(b.project(), was);
            assert_eq!(b.ask("state", json!({})).unwrap()["aside"], false);
            let t = b.e.store().target(id).unwrap();
            assert_eq!(secret(&b.e, &b.e.store(), &t).as_deref(), Some("Cookie: a=1"));
        }
        let dir = b.dir.path().join("data");
        b.e.close();
        drop(b.e);
        let e = Engine::open(&dir, false, false).unwrap();
        let p = e.store().project();
        assert!(p["name"] == "Mine" && p["dirty"] == true && p["file"] == f.as_str() && !is_aside(&e), "{p}");
        // The file was never touched.
        assert_eq!(look(Path::new(&f)).unwrap().query_row("SELECT COUNT(*) FROM targets", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        e.close();
    }
    #[test]
    fn a_project_from_elsewhere_gets_no_password_and_no_schedule() {
        let b = bench();
        let f = b.file("p.msec");
        b.ask("projectNew", json!({ "name": "P", "file": f })).unwrap();
        b.target("https://a.test/", 24);
        b.ask("projectSave", json!({})).unwrap();
        b.ask("projectOpen", json!({ "file": f })).unwrap();
        assert_eq!(b.project()["foreign"], false);
        // Somebody else points the same target to a machine of theirs.
        let db = Connection::open(&f).unwrap();
        db.execute("UPDATE targets SET address='https://evil.test/'", []).unwrap();
        drop(db);
        b.ask("projectOpen", json!({ "file": f })).unwrap();
        assert_eq!(b.project()["foreign"], true);
        let t = b.e.store().targets().unwrap().remove(0);
        assert!(t.address.contains("evil") && secret(&b.e, &b.e.store(), &t).is_none());
        b.ask("projectTrust", json!({})).unwrap();
        b.ask("projectOpen", json!({ "file": f })).unwrap();
        assert_eq!(b.project()["foreign"], false);
        b.e.close();
    }
    #[test]
    fn other_files_are_neither_opened_nor_written_over() {
        let b = bench();
        let f = b.file("x.msec");
        for bytes in [&b"hello"[..], b""] {
            std::fs::write(&f, bytes).unwrap();
            assert_eq!(b.ask("projectOpen", json!({ "file": f })).unwrap_err().code, "not-project");
            assert_eq!(b.ask("projectSave", json!({ "file": f })).unwrap_err().code, "not-project");
            assert_eq!(std::fs::read(&f).unwrap(), bytes);
        }
        for bad in ["x.msec", "", "../x.msec"] { assert!(b.ask("projectOpen", json!({ "file": bad })).is_err(), "{bad}") }
        // One of ours that was tampered with: what is open stays open.
        let g = b.file("y.msec");
        b.ask("projectNew", json!({ "name": "Y", "file": g })).unwrap();
        for sql in ["CREATE VIEW v AS SELECT 1", "CREATE TRIGGER t AFTER INSERT ON meta BEGIN SELECT 1; END", "INSERT INTO scans(id, name, kind, address, options, state, started) VALUES(1,'n','web','a','{}','done',1); INSERT INTO findings VALUES(1,1,3,'f','no json')", "DROP TABLE triage", "PRAGMA user_version=99"] {
            let h = b.file("z.msec");
            std::fs::copy(&g, &h).unwrap();
            Connection::open(&h).unwrap().execute_batch(sql).unwrap();
            let code = b.ask("projectOpen", json!({ "file": h })).unwrap_err().code;
            assert_eq!(code, if sql.contains("99") { "project-newer" } else { "project-damaged" }, "{sql}");
            assert_eq!(b.project()["name"], "Y");
        }
        assert!(!std::fs::read_dir(b.dir.path().join("data")).unwrap().flatten().any(|f| f.file_name().to_string_lossy().starts_with("open-")));
        b.e.close();
    }
    #[test]
    fn what_was_kept_before_there_were_projects_becomes_one() {
        let d = tempfile::tempdir().unwrap();
        {
            let db = Connection::open(d.path().join("security.db")).unwrap();
            for (t, c, _) in TABLES.iter().filter(|t| t.0 != "meta") { db.execute_batch(&format!("CREATE TABLE {t}({c})")).unwrap() }
            db.execute_batch("INSERT INTO targets VALUES(4,'old','source','/p',1,'{}',0,NULL); INSERT INTO scans(id,target_id,name,kind,address,options,state,started) VALUES(9,4,'old','source','/p','{}','done',5)").unwrap();
        }
        for _ in 0..2 {
            let e = Engine::open(d.path(), false, false).unwrap();
            assert!(e.store().target(4).unwrap().name == "old" && e.store().scan(9).unwrap()["state"] == "done" && e.store().dirty());
            e.close();
        }
    }
}
