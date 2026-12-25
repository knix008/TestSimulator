//! Everything kept: the open project (targets, scans with their findings and assets, how findings were
//! judged; see project.rs), and the program's own: settings, passwords, what the vulnerability databases said.
use crate::error::{Error, Result};
use crate::model::{Asset, Finding, Severity, Target};
use crate::util::now;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use std::path::Path;

pub struct Store {
    pub db: Connection,
}

/// The program's own: kept on this computer, whichever project is open.
const OWN: &str = "
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS secrets(key TEXT PRIMARY KEY, value BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS osv(id TEXT NOT NULL, ecosystem TEXT NOT NULL, package TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(ecosystem, package, id));
CREATE INDEX IF NOT EXISTS osv_id ON osv(id);
CREATE TABLE IF NOT EXISTS osv_sets(ecosystem TEXT PRIMARY KEY, at INTEGER NOT NULL, entries INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kev(cve TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS epss(cve TEXT PRIMARY KEY, score REAL NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS recent(file TEXT PRIMARY KEY, id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, hash TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS outbox(n INTEGER PRIMARY KEY AUTOINCREMENT, op TEXT NOT NULL, data TEXT NOT NULL);
";
/// The tables of a project, the same in the working file and in a .msec file: name, definition, columns.
pub const TABLES: &[(&str, &str, &str)] = &[
    ("meta", "key TEXT PRIMARY KEY, value TEXT NOT NULL", "key, value"),
    ("targets", "id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, address TEXT NOT NULL, authorized INTEGER NOT NULL, options TEXT NOT NULL, every_hours INTEGER NOT NULL DEFAULT 0, last_scan INTEGER", "id, name, kind, address, authorized, options, every_hours, last_scan"),
    ("scans", "id INTEGER PRIMARY KEY, target_id INTEGER, name TEXT NOT NULL, kind TEXT NOT NULL, address TEXT NOT NULL, options TEXT NOT NULL, state TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER, error TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '', looked TEXT NOT NULL DEFAULT '[]'", "id, target_id, name, kind, address, options, state, started, ended, error, notes, summary, looked"),
    ("findings", "id INTEGER PRIMARY KEY, scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE, severity INTEGER NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL", "id, scan_id, severity, fingerprint, data"),
    ("assets", "id INTEGER PRIMARY KEY, scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE, data TEXT NOT NULL", "id, scan_id, data"),
    ("triage", "target TEXT NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(target, fingerprint)", "target, fingerprint, status, note, at"),
    ("ai_notes", "fingerprint TEXT NOT NULL, kind TEXT NOT NULL, language TEXT NOT NULL, model TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(fingerprint, kind, language)", "fingerprint, kind, language, model, text, at"),
];

/// Findings are judged per target, so "accepted" on one computer says nothing about another.
fn triage_key(kind: &str, address: &str) -> String {
    format!("{kind}|{address}")
}

fn target_row(r: &Row) -> rusqlite::Result<Target> {
    Ok(Target { id: r.get(0)?, name: r.get(1)?, kind: r.get(2)?, address: r.get(3)?, authorized: r.get(4)?, options: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default(), every_hours: r.get(6)?, last_scan: r.get(7)? })
}
const TARGET: &str = "SELECT id, name, kind, address, authorized, options, every_hours, last_scan FROM targets";

impl Store {
    /// The program's database, with the project that is open attached to it as `p`.
    pub fn open(file: &Path) -> Result<Store> {
        let mut db = Connection::open(file)?;
        let work = if file == Path::new(":memory:") { ":memory:".into() } else { file.with_file_name("work.db").to_string_lossy().into_owned() };
        db.busy_timeout(std::time::Duration::from_secs(10))?;
        db.execute("ATTACH ?1 AS p", [work])?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA trusted_schema=OFF;")?;
        db.execute_batch(OWN)?;
        for (t, definition, _) in TABLES { db.execute_batch(&format!("CREATE TABLE IF NOT EXISTS p.{t}({definition})"))? }
        db.execute_batch("CREATE INDEX IF NOT EXISTS p.findings_scan ON findings(scan_id, severity); CREATE INDEX IF NOT EXISTS p.assets_scan ON assets(scan_id);")?;
        // Before there were projects everything was in the one database.
        if db.query_row("SELECT EXISTS(SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='targets')", [], |r| r.get(0))? {
            let t = db.transaction()?;
            for (n, _, columns) in TABLES.iter().filter(|x| x.0 != "meta") { t.execute(&format!("INSERT OR IGNORE INTO p.{n}({columns}) SELECT {columns} FROM main.{n}"), [])?; }
            t.commit()?;
            let t = db.transaction()?;
            for (n, ..) in TABLES.iter().rev().filter(|x| x.0 != "meta") { t.execute(&format!("DROP TABLE main.{n}"), [])?; }
            t.commit()?;
        }
        Ok(Store { db })
    }
    /// Scans that were running when the program ended.
    pub fn close_unfinished(&self) -> Result<()> {
        if self.db.execute("UPDATE scans SET state='stopped', ended=?1 WHERE state='running'", [now()])? > 0 { self.touch() }
        Ok(())
    }

    pub fn setting(&self, key: &str) -> Option<Value> {
        let t: Option<String> = self.db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0)).optional().ok()?;
        serde_json::from_str(&t?).ok()
    }
    pub fn set_setting(&self, key: &str, v: &Value) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO settings(key, value) VALUES(?1, ?2)", params![key, v.to_string()])?;
        Ok(())
    }

    pub fn targets(&self) -> Result<Vec<Target>> {
        let mut q = self.db.prepare(&format!("{TARGET} ORDER BY kind, name COLLATE NOCASE"))?;
        let rows = q.query_map([], target_row)?.collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }
    pub fn target(&self, id: i64) -> Result<Target> {
        self.db.query_row(&format!("{TARGET} WHERE id=?1"), [id], target_row).optional()?.ok_or_else(|| Error::new("no-target", id))
    }
    pub fn save_target(&self, t: &Target) -> Result<i64> {
        self.touch();
        if t.id > 0 {
            // An id given back by Undo comes again under the same number.
            self.db.execute("INSERT INTO targets(id, name, kind, address, authorized, options, every_hours, last_scan) VALUES(?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(id) DO UPDATE SET name=?2, kind=?3, address=?4, authorized=?5, options=?6, every_hours=?7", params![t.id, t.name, t.kind, t.address, t.authorized, t.options.to_string(), t.every_hours, t.last_scan])?;
            return Ok(t.id);
        }
        self.db.execute("INSERT INTO targets(name, kind, address, authorized, options, every_hours) VALUES(?1,?2,?3,?4,?5,?6)", params![t.name, t.kind, t.address, t.authorized, t.options.to_string(), t.every_hours])?;
        Ok(self.db.last_insert_rowid())
    }
    pub fn delete_target(&self, id: i64) -> Result<()> {
        self.db.execute("DELETE FROM targets WHERE id=?1", [id])?;
        self.touch();
        Ok(())
    }

    pub fn begin_scan(&self, t: &Target) -> Result<i64> {
        self.touch();
        self.db.execute("INSERT INTO scans(target_id, name, kind, address, options, state, started) VALUES(?1,?2,?3,?4,?5,'running',?6)", params![(t.id > 0).then_some(t.id), t.name, t.kind, t.address, t.options.to_string(), now()])?;
        let id = self.db.last_insert_rowid();
        self.db.execute("UPDATE targets SET last_scan=?2 WHERE id=?1", params![t.id, now()])?;
        Ok(id)
    }
    pub fn end_scan(&self, id: i64, state: &str, error: &str, notes: &[Value], looked: &[String]) -> Result<()> {
        self.touch();
        self.db.execute("UPDATE scans SET state=?2, error=?3, notes=?4, ended=?5, looked=?6 WHERE id=?1", params![id, state, error, Value::from(notes.to_vec()).to_string(), now(), serde_json::to_string(looked)?])?;
        Ok(())
    }
    /// The rules a scan looked at, found or not.
    pub fn looked(&self, id: i64) -> Result<Vec<String>> {
        let t: String = self.db.query_row("SELECT looked FROM scans WHERE id=?1", [id], |r| r.get(0)).optional()?.ok_or_else(|| Error::new("no-scan", id))?;
        Ok(serde_json::from_str(&t)?)
    }
    pub fn delete_scan(&self, id: i64) -> Result<()> {
        self.db.execute("DELETE FROM scans WHERE id=?1", [id])?;
        self.touch();
        Ok(())
    }
    pub fn set_summary(&self, id: i64, text: &str) -> Result<()> {
        self.db.execute("UPDATE scans SET summary=?2 WHERE id=?1", params![id, text])?;
        self.touch();
        Ok(())
    }

    pub fn add_finding(&self, scan: i64, f: &Finding) -> Result<i64> {
        self.db.execute("INSERT INTO findings(scan_id, severity, fingerprint, data) VALUES(?1,?2,?3,?4)", params![scan, f.severity as i64, f.fingerprint, serde_json::to_string(f)?])?;
        Ok(self.db.last_insert_rowid())
    }
    pub fn add_assets(&mut self, scan: i64, list: &[Asset]) -> Result<()> {
        let t = self.db.transaction()?;
        for a in list {
            t.execute("INSERT INTO assets(scan_id, data) VALUES(?1,?2)", params![scan, serde_json::to_string(a)?])?;
        }
        t.commit()?;
        Ok(())
    }
    pub fn assets(&self, scan: i64) -> Result<Vec<Asset>> {
        let mut q = self.db.prepare("SELECT data FROM assets WHERE scan_id=?1 ORDER BY id")?;
        let rows = q.query_map([scan], |r| r.get::<_, String>(0))?.filter_map(|t| serde_json::from_str(&t.ok()?).ok()).collect();
        Ok(rows)
    }

    pub fn findings(&self, scan: i64) -> Result<Vec<Finding>> {
        let (kind, address): (String, String) = self.db.query_row("SELECT kind, address FROM scans WHERE id=?1", [scan], |r| Ok((r.get(0)?, r.get(1)?))).optional()?.ok_or_else(|| Error::new("no-scan", scan))?;
        let mut q = self.db.prepare("SELECT f.id, f.data, CASE WHEN t.status='fixed' AND t.at<s.started THEN 'open' ELSE t.status END, t.note FROM findings f JOIN scans s ON s.id=f.scan_id LEFT JOIN triage t ON t.fingerprint=f.fingerprint AND t.target=?2 WHERE f.scan_id=?1 ORDER BY f.severity DESC, f.id")?;
        let rows = q.query_map(params![scan, triage_key(&kind, &address)], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, data, status, note) = row?;
            let mut f: Finding = serde_json::from_str(&data)?;
            f.id = id;
            f.scan_id = scan;
            f.status = status.unwrap_or_else(|| "open".into());
            f.note = note.unwrap_or_default();
            out.push(f);
        }
        Ok(out)
    }
    pub fn finding(&self, id: i64) -> Result<Finding> {
        let scan: i64 = self.db.query_row("SELECT scan_id FROM findings WHERE id=?1", [id], |r| r.get(0)).optional()?.ok_or_else(|| Error::new("no-finding", id))?;
        self.findings(scan)?.into_iter().find(|f| f.id == id).ok_or_else(|| Error::new("no-finding", id))
    }
    pub fn judge(&self, id: i64, status: &str, note: &str) -> Result<()> {
        if !["open", "confirmed", "false", "accepted", "fixed"].contains(&status) {
            return Err(Error::new("data", status));
        }
        self.touch();
        self.db.execute("INSERT OR REPLACE INTO triage(target, fingerprint, status, note, at) SELECT s.kind || '|' || s.address, f.fingerprint, ?2, ?3, ?4 FROM findings f JOIN scans s ON s.id=f.scan_id WHERE f.id=?1", params![id, status, note, now()])?;
        Ok(())
    }

    /// A scan as the page shows it: with the number of findings that still count, by severity.
    pub fn scan(&self, id: i64) -> Result<Value> {
        self.scan_rows("WHERE s.id=?1", params![id])?.pop().ok_or_else(|| Error::new("no-scan", id))
    }
    pub fn scan_ids(&self) -> Result<Vec<i64>> {
        let mut q = self.db.prepare("SELECT id FROM scans")?;
        let rows = q.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }
    pub fn scans(&self) -> Result<Vec<Value>> {
        self.scan_rows("ORDER BY s.started DESC, s.id DESC LIMIT 500", params![])
    }
    fn scan_rows(&self, tail: &str, p: &[&dyn rusqlite::ToSql]) -> Result<Vec<Value>> {
        let mut q = self.db.prepare(&format!("SELECT s.id, s.target_id, s.name, s.kind, s.address, s.options, s.state, s.started, s.ended, s.error, s.notes, s.summary FROM scans s {tail}"))?;
        let mut rows: Vec<Value> = q
            .query_map(p, |r| {
                let parse = |t: String| serde_json::from_str::<Value>(&t).unwrap_or_default();
                Ok(json!({ "id": r.get::<_, i64>(0)?, "targetId": r.get::<_, Option<i64>>(1)?, "name": r.get::<_, String>(2)?, "kind": r.get::<_, String>(3)?, "address": r.get::<_, String>(4)?, "options": parse(r.get(5)?), "state": r.get::<_, String>(6)?, "started": r.get::<_, i64>(7)?, "ended": r.get::<_, Option<i64>>(8)?, "error": r.get::<_, String>(9)?, "notes": parse(r.get(10)?), "summary": r.get::<_, String>(11)? }))
            })?
            .collect::<rusqlite::Result<_>>()?;
        // "Fixed" holds until a later check finds it again.
        let mut count = self.db.prepare("SELECT f.severity, COUNT(*) FROM findings f JOIN scans s ON s.id=f.scan_id LEFT JOIN triage t ON t.fingerprint=f.fingerprint AND t.target=?2 WHERE f.scan_id=?1 AND COALESCE(t.status,'open') NOT IN ('false','accepted') AND NOT (COALESCE(t.status,'open')='fixed' AND t.at>=s.started) GROUP BY f.severity")?;
        for s in &mut rows {
            let key = triage_key(s["kind"].as_str().unwrap_or(""), s["address"].as_str().unwrap_or(""));
            let mut counts = [0i64; 5];
            for row in count.query_map(params![s["id"].as_i64(), key], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
                let (sev, n) = row?;
                counts[sev.clamp(0, 4) as usize] = n;
            }
            s["counts"] = Severity::ALL.iter().map(|v| (v.name().to_string(), json!(counts[*v as usize]))).collect::<serde_json::Map<_, _>>().into();
            s["score"] = json!(score(&counts));
        }
        Ok(rows)
    }

    pub fn cached(&self, key: &str, days: i64) -> Option<String> {
        self.db.query_row("SELECT value FROM cache WHERE key=?1 AND at>?2", params![key, now() - days * 86_400_000], |r| r.get(0)).optional().ok()?
    }
    pub fn cache(&self, key: &str, value: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO cache(key, value, at) VALUES(?1,?2,?3)", params![key, value, now()])?;
        Ok(())
    }
    pub fn ai_notes(&self, fingerprint: &str, language: &str) -> Result<Value> {
        let mut q = self.db.prepare("SELECT kind, model, text, at FROM ai_notes WHERE fingerprint=?1 AND language=?2")?;
        let rows: Vec<(String, Value)> = q.query_map([fingerprint, language], |r| Ok((r.get(0)?, json!({ "model": r.get::<_, String>(1)?, "text": r.get::<_, String>(2)?, "at": r.get::<_, i64>(3)? }))))?.collect::<rusqlite::Result<_>>()?;
        Ok(rows.into_iter().collect::<serde_json::Map<_, _>>().into())
    }
    pub fn save_ai_note(&self, fingerprint: &str, kind: &str, language: &str, model: &str, text: &str) -> Result<()> {
        self.touch();
        self.db.execute("INSERT OR REPLACE INTO ai_notes VALUES(?1,?2,?3,?4,?5,?6)", params![fingerprint, kind, language, model, text, now()])?;
        Ok(())
    }
}

/// 100 is nothing found. One critical finding leaves at most 40, one high at most 65: many small
/// things never look worse than one that lets somebody in. `counts` is in the order of Severity.
pub fn score(counts: &[i64; 5]) -> i64 {
    let [_, low, medium, high, critical] = *counts;
    let fall = |n: i64, first: f64, most: f64| if n == 0 { 0.0 } else { first + (most - first) * (1.0 - 0.85f64.powi((n - 1).min(200) as i32)) };
    let lost = fall(critical, 60.0, 90.0).max(fall(high, 35.0, 60.0)).max(fall(medium, 12.0, 35.0)).max(fall(low, 3.0, 12.0));
    let extra = if critical > 0 { fall(high, 2.0, 8.0) } else if high > 0 { fall(medium, 1.0, 6.0) } else if medium > 0 { fall(low, 1.0, 4.0) } else { 0.0 };
    (100.0 - lost - extra).round().max(0.0) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worse_findings_give_a_lower_score() {
        assert_eq!(score(&[9, 0, 0, 0, 0]), 100);
        let one = |i: usize| { let mut c = [0; 5]; c[i] = 1; score(&c) };
        assert!(one(4) <= 40 && one(3) <= 65 && one(3) > one(4) && one(2) > one(3) && one(1) > one(2));
        assert!(score(&[0, 500, 0, 0, 0]) > one(3));
        assert!(score(&[0, 0, 0, 0, 50]) >= 0);
    }

    #[test]
    fn judging_follows_the_finding_into_the_next_scan_of_the_same_target_only() {
        let s = Store::open(Path::new(":memory:")).unwrap();
        let t = |address: &str| Target { name: "t".into(), kind: "source".into(), address: address.into(), ..Default::default() };
        let mut f = Finding::new("x", Severity::High, "a.py:3").param("file", "a.py");
        f.mark();
        let add = |address: &str, f: &Finding| { let scan = s.begin_scan(&t(address)).unwrap(); s.add_finding(scan, f).unwrap(); scan };
        let first = add("/p", &f);
        let id = s.findings(first).unwrap()[0].id;
        s.judge(id, "false", "test data").unwrap();
        // The line moved; the finding is the same.
        f.location = "a.py:9".into();
        f.mark();
        let (same, other) = (add("/p", &f), add("/q", &f));
        assert_eq!(s.findings(same).unwrap()[0].status, "false");
        assert_eq!(s.scan(same).unwrap()["counts"]["high"], 0);
        assert_eq!(s.findings(other).unwrap()[0].status, "open");
        assert!(s.judge(id, "nonsense", "").is_err());
        // Said to be fixed, and yet found by a later check: it is open again there.
        s.judge(id, "fixed", "patched").unwrap();
        assert_eq!((s.findings(same).unwrap()[0].status.as_str(), s.scan(same).unwrap()["counts"]["high"].as_i64()), ("fixed", Some(0)));
        std::thread::sleep(std::time::Duration::from_millis(5));
        let later = add("/p", &f);
        let l = s.findings(later).unwrap();
        assert_eq!((l[0].status.as_str(), l[0].note.as_str(), s.scan(later).unwrap()["counts"]["high"].as_i64()), ("open", "patched", Some(1)));
    }
}
