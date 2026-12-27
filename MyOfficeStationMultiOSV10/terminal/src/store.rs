//! The database of a terminal that lasts: people with card, PIN and rights, the numbers of their
//! faces, what the server still has to hear, and the log. One SQLite file, `terminal.db`; what tells
//! about somebody is encrypted in it, the key is a file of its own. Only what changed is written.
use crate::device::Memory;
use crate::journal::Entry;
use net::vault::Vault;
use rusqlite::{params, Connection, OptionalExtension};
use serde::de::DeserializeOwned;
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

/// Of the log; the oldest go when there are more.
const MOST: i64 = 200_000;

pub struct Store { db: Mutex<Connection>, vault: Arc<Vault>, seen: Mutex<HashMap<(&'static str, String), u64>> }

fn say(e: impl std::fmt::Display) -> String { e.to_string() }
fn hash(b: &[u8]) -> u64 { let mut h = DefaultHasher::new(); b.hash(&mut h); h.finish() }
fn guard<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
/// The parts of the memory that have a row for each entry.
const PARTS: [&str; 4] = ["people", "faces", "uploads", "waiting"];

impl Store {
    pub fn open(file: &Path, vault: Arc<Vault>) -> Result<Store, String> { Self::with(Connection::open(file).map_err(say)?, vault) }
    /// Forgotten with the program: for tests and terminals that keep nothing.
    pub fn passing() -> Store {
        let d = std::env::temp_dir().join(format!("terminal-{}", net::hex(&net::random::<12>())));
        let v = Vault::open(&d).expect("a folder for temporary files");
        let _ = std::fs::remove_file(d);
        Self::with(Connection::open_in_memory().expect("memory"), Arc::new(v)).expect("an empty database")
    }
    fn with(db: Connection, vault: Arc<Vault>) -> Result<Store, String> {
        let _ = db.busy_timeout(std::time::Duration::from_secs(5));
        // What is deleted is overwritten: a face that was taken back must not stay in the file.
        db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;
            CREATE TABLE IF NOT EXISTS state (name TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS people (name TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS faces (name TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS uploads (name TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS waiting (name TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS logs (n INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, event INTEGER NOT NULL, data BLOB NOT NULL);
            CREATE INDEX IF NOT EXISTS logs_kind ON logs (kind, n);").map_err(say)?;
        Ok(Store { db: Mutex::new(db), vault, seen: Mutex::default() })
    }
    fn seal(&self, v: &impl serde::Serialize) -> Vec<u8> { self.vault.lock(&serde_json::to_vec(v).unwrap_or_default()) }
    fn unseal<T: DeserializeOwned>(&self, b: &[u8]) -> Option<T> { serde_json::from_slice(&self.vault.unlock(b)?).ok() }

    /// What is in it. An error when the key does not fit: nothing is overwritten then.
    pub fn load(&self) -> Result<Memory, String> {
        let (db, mut seen) = (guard(&self.db), guard(&self.seen));
        let mut parts: Vec<BTreeMap<String, serde_json::Value>> = vec![];
        for part in PARTS {
            let mut all = BTreeMap::new();
            let mut q = db.prepare(&format!("SELECT name, data FROM {part} ORDER BY name")).map_err(say)?;
            for r in q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))).map_err(say)? {
                let (name, data) = r.map_err(say)?;
                let v = self.vault.unlock(&data).ok_or("terminal-damaged")?;
                seen.insert((part, name.clone()), hash(&v));
                all.insert(name, serde_json::from_slice(&v).map_err(|_| "terminal-damaged")?);
            }
            parts.push(all);
        }
        let rest: Option<Vec<u8>> = db.query_row("SELECT data FROM state WHERE name = 'rest'", [], |r| r.get(0)).optional().map_err(say)?;
        let rest = match rest { Some(b) => self.unseal(&b).ok_or("terminal-damaged")?, None => serde_json::Value::Null };
        Memory::from_parts(parts, rest).ok_or("terminal-damaged".into())
    }
    /// All that is new in one step: after a power cut it is the old state or the new one.
    pub fn save(&self, m: &Memory) -> Result<(), String> {
        let (parts, rest) = m.parts();
        let (mut db, mut seen) = (guard(&self.db), guard(&self.seen));
        let t = db.transaction().map_err(say)?;
        let mut news = vec![];
        let mut now = std::collections::HashSet::new();
        for (part, all) in PARTS.iter().zip(parts) {
            for (name, v) in all {
                let b = serde_json::to_vec(&v).map_err(say)?;
                let (key, h) = ((*part, name), hash(&b));
                if seen.get(&key) != Some(&h) {
                    t.execute(&format!("INSERT INTO {part} (name, data) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET data = excluded.data"), params![key.1, self.vault.lock(&b)]).map_err(say)?;
                    news.push((key.clone(), h));
                }
                now.insert(key);
            }
        }
        let gone: Vec<_> = seen.keys().filter(|k| !now.contains(*k)).cloned().collect();
        for (part, name) in &gone { t.execute(&format!("DELETE FROM {part} WHERE name = ?1"), [name]).map_err(say)?; }
        t.execute("INSERT INTO state (name, data) VALUES ('rest', ?1) ON CONFLICT (name) DO UPDATE SET data = excluded.data", [self.seal(&rest)]).map_err(say)?;
        t.commit().map_err(say)?;
        for k in gone { seen.remove(&k); }
        seen.extend(news);
        Ok(())
    }

    // ───────────── the log

    pub fn log_add(&self, mut e: Entry) -> Result<i64, String> {
        let db = guard(&self.db);
        let last: i64 = db.query_row("SELECT COALESCE(max(n), 0) FROM logs", [], |r| r.get(0)).map_err(say)?;
        e.n = chrono::Utc::now().timestamp_millis().max(last + 1).max(self.mark(&db, "told") + 1);
        db.execute("INSERT INTO logs (n, at, kind, event, data) VALUES (?1, ?2, ?3, ?4, ?5)", params![e.n, e.at, e.kind, e.event, self.seal(&(&e.what, &e.pin, &e.name, &e.detail))]).map_err(say)?;
        // Looked at now and then only.
        if e.n % 64 == 0 { db.execute("DELETE FROM logs WHERE n <= (SELECT n FROM logs ORDER BY n DESC LIMIT 1 OFFSET ?1)", [MOST]).map_err(say)?; }
        Ok(e.n)
    }
    fn rows(&self, sql: &str, p: impl rusqlite::Params, most: usize, fits: impl Fn(&Entry) -> bool) -> Vec<Entry> {
        let db = guard(&self.db);
        let Ok(mut q) = db.prepare(sql) else { return vec![] };
        let Ok(all) = q.query_map(p, |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, bool>(3)?, r.get::<_, Vec<u8>>(4)?))) else { return vec![] };
        all.flatten().filter_map(|(n, at, kind, event, data)| {
            let (what, pin, name, detail) = self.unseal(&data)?;
            Some(Entry { n, at, kind, what, pin, name, detail, event })
        }).filter(fits).take(most).collect()
    }
    /// The newest first; `text` is looked for in everything.
    pub fn log_read(&self, kind: &str, text: &str, from: &str, to: &str, most: usize) -> Vec<Entry> {
        let t = text.trim().to_lowercase();
        let to = if to.is_empty() { "9999".to_string() } else { format!("{to} 99") };
        self.rows("SELECT n, at, kind, event, data FROM logs WHERE (?1 = '' OR kind = ?1) AND at >= ?2 AND at <= ?3 ORDER BY n DESC", params![kind, from, to], most, |e| t.is_empty() || [&e.at, &e.what, &e.pin, &e.name, &e.detail].iter().any(|v| v.to_lowercase().contains(&t)))
    }
    /// The oldest first, after a number.
    pub fn log_after(&self, n: i64, most: usize) -> Vec<Entry> { self.rows("SELECT n, at, kind, event, data FROM logs WHERE n > ?1 ORDER BY n", [n], most, |_| true) }
    pub fn log_count(&self) -> i64 { guard(&self.db).query_row("SELECT count(*) FROM logs", [], |r| r.get(0)).unwrap_or(0) }

    fn mark(&self, db: &Connection, name: &str) -> i64 { db.query_row("SELECT data FROM state WHERE name = ?1", [name], |r| r.get::<_, Vec<u8>>(0)).ok().and_then(|b| self.unseal(&b)).unwrap_or(0) }
    /// How far somebody has read the log: "told" the server, "filed" the files.
    pub fn marked(&self, name: &str) -> i64 { self.mark(&guard(&self.db), name) }
    pub fn set_mark(&self, name: &str, n: i64) -> Result<(), String> { guard(&self.db).execute("INSERT INTO state (name, data) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET data = excluded.data", params![name, self.seal(&n)]).map(|_| ()).map_err(say) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::{Device, Keep};

    #[test]
    fn a_terminal_lasts_and_nobody_can_read_it() {
        let d = tempfile::tempdir().unwrap();
        let (file, v) = (d.path().join("terminal.db"), Arc::new(Vault::open(&d.path().join("k")).unwrap()));
        let open = || { let s = Arc::new(Store::open(&file, v.clone()).unwrap()); Device::new("T", "Face", None, 1, Keep::stored(s).unwrap()) };
        let one = open();
        one.register("7", "KimHaneul", vec![0.6, 0.8], b"picture");
        one.register("8", "Other", vec![0.0, 1.0], b"picture");
        one.forget("8");
        one.show("7", 1);
        drop(one);
        let two = open();
        let m = two.memory().clone();
        assert_eq!((m.faces, m.users["7"]["name"].as_str(), two.decide("7", 1), two.decide("8", 1)), (BTreeMap::from([("7".to_string(), vec![0.6, 0.8])]), "KimHaneul", 0, 27));
        assert_eq!(two.journal().unwrap().read("visit", "haneul", 9).len(), 1);
        drop(two);
        for f in std::fs::read_dir(d.path()).unwrap().flatten() { let b = std::fs::read(f.path()).unwrap(); assert!(!b.windows(9).any(|w| w == b"KimHaneul"), "{:?}", f.path()) }
        // Another key: nothing is read, and nothing is lost.
        let wrong = Store::open(&file, Arc::new(Vault::open(&d.path().join("other")).unwrap())).unwrap();
        assert!(Keep::stored(Arc::new(wrong)).is_err());
        assert_eq!(open().memory().users.len(), 1);
    }
}
