//! The face terminal: webcam, networks and terminal put together. What it knows about people is
//! encrypted in the database terminal.db; the key is beside it in terminal.key.
use camera::settings::Settings;
use camera::source::Source;
use face::reader::{of_photo, Care, Reader};
use net::logfile::{line, Files};
use net::vault::Vault;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use terminal::device::{Device, Keep, Link, Memory};
use terminal::journal::{Entry, ADMIN, SYSTEM};
use terminal::store::Store;
use terminal::words;

/// How alike a face must be; strangers reach about 0.3, one person mostly 0.6 and more.
const LEVEL: f32 = 0.45;
const STRICT: f32 = 0.55;

pub struct Gate { pub source: Arc<Source>, pub device: Arc<Device>, pub reader: Arc<Reader>, pub store: Arc<Store>, logs: Logs, stop: Arc<AtomicBool>, recent: Arc<Mutex<VecDeque<Value>>> }

impl Gate {
    pub fn open(folder: &Path, s: &Settings, engine: Arc<face::Engine>, tell: impl Fn(&str, Value) + Send + Sync + 'static) -> Result<Gate, String> {
        std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        let vault = Arc::new(Vault::open(&folder.join("terminal.key")).map_err(|e| e.to_string())?);
        let store = Arc::new(Store::open(&folder.join("terminal.db"), vault.clone())?);
        older(folder, &vault, &store)?;
        let keep = Keep::stored(store.clone())?;
        let eyes = engine.clone();
        let device = Device::new(&s.sn, "MyOfficeStation Face", s.join.then_some(s.server.as_str()), 1, Keep { read: Some(Box::new(move |j| of_photo(&eyes, j))), trust: if s.certificate.is_empty() { net::client::Trust::System } else { net::client::Trust::Only(s.certificate.clone()) }, ..keep });
        device.record(SYSTEM, "started", "", env!("CARGO_PKG_VERSION"));
        let source = Source::new(&s.source, s.size());
        let recent = Arc::new(Mutex::new(VecDeque::new()));
        let (eye, list, book) = (source.clone(), recent.clone(), device.clone());
        let reader = Reader::start(engine, device.clone(), Care { level: if s.strict { STRICT } else { LEVEL }, alive: s.liveness }, Box::new(move |n| eye.next(n)), Arc::new(move |k, v| {
            if k == "visit" { let mut l = list.lock().unwrap_or_else(|e| e.into_inner()); l.push_front(v.clone()); l.truncate(30); }
            if k == "registered" {
                let t = |k: &str| v[k].as_str().unwrap_or("").to_string();
                if t("error").is_empty() { book.record(ADMIN, "registered", &t("pin"), "") } else { book.record(ADMIN, "register-failed", &t("pin"), &t("error")) }
            }
            tell(k, v);
        }));
        device.clone().run();
        let logs = Logs { folder: folder.join("logs"), megabytes: s.log_megabytes, keep: s.log_keep as usize };
        let stop = Arc::new(AtomicBool::new(false));
        if s.log_files {
            let (logs, store, stop, pause) = (logs.clone(), store.clone(), stop.clone(), Duration::from_secs(u64::from(s.log_minutes) * 60));
            std::thread::spawn(move || {
                // At once too: what the last run did not write.
                let mut last: Option<Instant> = None;
                while !stop.load(Ordering::SeqCst) {
                    if last.is_none_or(|t| t.elapsed() >= pause) { last = Some(Instant::now()); if let Err(e) = logs.write(&store) { eprintln!("log files: {e}") } }
                    std::thread::sleep(Duration::from_millis(500));
                }
            });
        }
        Ok(Gate { source, device, reader, store, logs, stop, recent })
    }

    pub fn state(&self) -> Value {
        let m = self.device.memory();
        json!({
            "link": match self.device.link() { Link::Alone => "alone", Link::Away => "away", Link::Waiting => "waiting", Link::On => "on" },
            "joined": m.joined, "faces": m.faces.len(), "people": m.users.len(), "logs": self.store.log_count(), "logFolder": self.logs.folder.display().to_string(), "recent": *self.recent.lock().unwrap_or_else(|e| e.into_inner()),
        })
    }
    /// Something done in the administrator's menu.
    pub fn note(&self, what: &str, pin: &str, detail: &str) { self.device.record(ADMIN, what, pin, detail) }
    pub fn logs(&self, kind: &str, text: &str, from: &str, to: &str, most: usize) -> Vec<Entry> { self.store.log_read(kind, text, from, to, most) }
    /// What came since the last file, now.
    pub fn write_logs(&self) -> Result<usize, String> { self.logs.write(&self.store) }
    /// Everybody as a table: number, name, card, dates, whether there is a face. No face data.
    pub fn people_csv(&self) -> String {
        let m = self.device.memory();
        let mut out = String::from("\u{feff}pin,name,card,starts,ends,face\r\n");
        for (p, u) in &m.users {
            let g = |k: &str| u.get(k).filter(|v| v.as_str() != "0").map_or("", String::as_str);
            out += &line(&[p, g("name"), g("cardno"), g("starttime"), g("endtime"), if m.faces.contains_key(p) { "1" } else { "0" }]);
        }
        out
    }
    pub fn people(&self) -> Value {
        let m = self.device.memory();
        let mut all: Vec<Value> = m.users.iter().map(|(p, u)| json!({ "pin": p, "name": u.get("name"), "face": m.faces.contains_key(p), "own": m.own.contains(p) })).collect();
        all.sort_by_key(|p| p["pin"].as_str().and_then(|p| p.parse::<u64>().ok()));
        let next = m.users.keys().filter_map(|p| p.parse::<u64>().ok()).max().unwrap_or(0).max(5000) + 1;
        json!({ "people": all, "next": next.to_string() })
    }
    pub fn register(&self, pin: &str, name: &str, consent: bool) -> Result<(), String> {
        if !consent { return Err("consent".into()) }
        if !words::pin_ok(pin) { return Err("pin".into()) }
        let name = words::safe(name).chars().take(80).collect::<String>();
        if name.is_empty() { return Err("name-missing".into()) }
        if self.device.memory().users.get(pin).and_then(|u| u.get("name")).is_some_and(|n| *n != name) { return Err("pin-taken".into()) }
        self.reader.register(pin, &name, Duration::from_secs(40));
        self.device.record(ADMIN, "register-begun", pin, &name);
        Ok(())
    }
}
const HEAD: &str = "at,kind,what,number,name,detail";
pub fn log_line(e: &Entry) -> String { line(&[&e.at, &e.kind, &e.what, &e.pin, &e.name, &e.detail]) }
pub fn log_csv(all: &[Entry]) -> String { format!("\u{feff}{HEAD}\r\n{}", all.iter().map(log_line).collect::<String>()) }

/// The log as files in the folder `logs`.
#[derive(Clone)]
struct Logs { folder: PathBuf, megabytes: u32, keep: usize }
impl Logs {
    fn write(&self, store: &Store) -> Result<usize, String> {
        let files = Files { folder: &self.folder, stem: "terminal", head: HEAD, largest: u64::from(self.megabytes) << 20, keep: self.keep };
        let day = chrono::Local::now().format("%Y%m%d").to_string();
        let mut n = 0;
        loop {
            let some = store.log_after(store.marked("filed"), 5000);
            let Some(last) = some.last() else { return Ok(n) };
            files.append(&day, &some.iter().map(log_line).collect::<Vec<_>>()).map_err(|e| e.to_string())?;
            store.set_mark("filed", last.n)?;
            n += some.len();
        }
    }
}
/// People from before there was a database. The old file goes once everything is in the new one: it
/// would keep faces that are taken back later.
fn older(folder: &Path, vault: &Vault, store: &Store) -> Result<(), String> {
    let file = folder.join("terminal.dat");
    let b = match std::fs::read(&file) { Ok(b) => b, Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()), Err(e) => return Err(e.to_string()) };
    let old: Memory = vault.unlock(&b).and_then(|b| serde_json::from_slice(&b).ok()).ok_or("terminal-damaged")?;
    if store.load()?.users.is_empty() { store.save(&old)?; }
    let there = store.load()?;
    if old.users.keys().all(|p| there.users.contains_key(p)) && old.faces.keys().all(|p| there.faces.contains_key(p)) { std::fs::remove_file(&file).map_err(|e| e.to_string())? }
    Ok(())
}
impl Drop for Gate {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.device.record(SYSTEM, "stopped", "", "");
        self.reader.stop();
        self.device.end();
        self.source.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_file_of_before_moves_into_the_database() {
        let d = tempfile::tempdir().unwrap();
        let vault = Arc::new(Vault::open(&d.path().join("terminal.key")).unwrap());
        let m: Memory = serde_json::from_value(json!({ "users": { "7": { "pin": "7", "name": "Kim" } }, "faces": { "7": [0.6, 0.8] }, "own": ["7"] })).unwrap();
        std::fs::write(d.path().join("terminal.dat"), vault.lock(&serde_json::to_vec(&m).unwrap())).unwrap();
        let store = Store::open(&d.path().join("terminal.db"), vault.clone()).unwrap();
        older(d.path(), &vault, &store).unwrap();
        let m = store.load().unwrap();
        assert_eq!((m.users["7"]["name"].as_str(), m.faces["7"].as_slice(), m.own.contains("7"), d.path().join("terminal.dat").exists()), ("Kim", &[0.6f32, 0.8][..], true, false));
        // The log as files: each line once.
        let logs = Logs { folder: d.path().join("logs"), megabytes: 1, keep: 0 };
        store.log_add(Entry { at: "2026-12-31 08:00:00".into(), kind: ADMIN.into(), what: "registered".into(), ..Entry::default() }).unwrap();
        assert_eq!((logs.write(&store), logs.write(&store)), (Ok(1), Ok(0)));
    }
}
