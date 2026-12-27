//! The logs as files, again and again: visits, what administrators did, the terminals' own logs. How
//! often and how large is chosen on the settings page. The database stays the place they are read from.
use crate::api::t;
use crate::db::{self, Db};
use crate::{fail, now, params, Fail, Station};
use net::logfile::{line, Files};
use serde_json::{json, Value};
use std::path::PathBuf;

/// Name, head, and the rows after a number.
const KINDS: [(&str, &str, &str); 3] = [
    ("events", "at,class,event,number,name,door,terminal,by,note", "SELECT id, at, class, event, pin, name, door, device, method, note FROM events WHERE id > ?1 ORDER BY id LIMIT 5000"),
    ("audit", "at,account,action,detail", "SELECT id, at, operator, action, detail FROM audit WHERE id > ?1 ORDER BY id LIMIT 5000"),
    ("terminals", "at,terminal,kind,what,number,name,detail", "SELECT id, at, sn, kind, what, pin, name, detail FROM device_logs WHERE id > ?1 ORDER BY id LIMIT 5000"),
];
const ORDER: [&[&str]; 3] = [&["at", "class", "event", "pin", "name", "door", "device", "method", "note"], &["at", "operator", "action", "detail"], &["at", "sn", "kind", "what", "pin", "name", "detail"]];

impl Station {
    pub(crate) fn logfile_settings(&self, c: &Db) -> Result<Value, Fail> {
        let mut v = json!({ "on": false, "minutes": 60, "megabytes": 10, "keep": 90, "folder": "", "kinds": ["events", "audit", "terminals"] });
        let kept: Value = serde_json::from_str(&db::setting(c, "logFiles")?).unwrap_or_default();
        for (k, x) in kept.as_object().into_iter().flatten() { v[k] = x.clone(); }
        Ok(v)
    }
    fn log_folder(&self, v: &Value) -> PathBuf { if t(v, "folder").is_empty() { self.folder.join("logs") } else { PathBuf::from(t(v, "folder")) } }
    fn log_files<'a>(&self, v: &Value, folder: &'a std::path::Path, i: usize) -> Files<'a> {
        Files { folder, stem: KINDS[i].0, head: KINDS[i].1, largest: v["megabytes"].as_u64().unwrap_or(10).clamp(1, 1024) << 20, keep: v["keep"].as_u64().unwrap_or(0) as usize }
    }
    /// For the settings page: what is chosen, where it goes, what is there.
    pub(crate) fn logfile_state(&self) -> Result<Value, Fail> {
        let (mut v, state) = self.work(|c| Ok((self.logfile_settings(c)?, serde_json::from_str::<Value>(&db::setting(c, "logFilesAt")?).unwrap_or_default())))?;
        let folder = self.log_folder(&v);
        let mut files: Vec<Value> = (0..KINDS.len()).flat_map(|i| self.log_files(&v, &folder, i).list()).map(|(p, n)| json!({ "name": p.file_name().map(|n| n.to_string_lossy()), "size": n })).collect();
        files.sort_by(|a, b| t(b, "name").cmp(t(a, "name")));
        v["where"] = json!(folder.display().to_string());
        v["last"] = state["last"].clone();
        v["problem"] = state["problem"].clone();
        v["count"] = json!(files.len());
        v["size"] = json!(files.iter().filter_map(|f| f["size"].as_u64()).sum::<u64>());
        files.truncate(30);
        v["files"] = json!(files);
        Ok(v)
    }
    pub(crate) fn logfile_save(&self, b: &Value, who: &str) -> Result<Value, Fail> {
        let folder = t(b, "folder");
        if !folder.is_empty() && !std::path::Path::new(folder).is_absolute() { return fail(400, "log-folder") }
        let kinds: Vec<&str> = KINDS.iter().map(|k| k.0).filter(|k| b["kinds"].as_array().is_some_and(|a| a.iter().any(|x| x == k))).collect();
        let v = json!({ "on": b["on"] == true, "minutes": b["minutes"].as_i64().unwrap_or(60).clamp(1, 43_200), "megabytes": b["megabytes"].as_i64().unwrap_or(10).clamp(1, 1024), "keep": b["keep"].as_i64().unwrap_or(90).clamp(0, 100_000), "folder": folder, "kinds": kinds });
        if v["on"] == true {
            // Said now, not found out by nobody at night.
            let f = self.log_folder(&v);
            let probe = f.join(".try");
            std::fs::create_dir_all(&f).and_then(|()| std::fs::write(&probe, b"")).and_then(|()| std::fs::remove_file(&probe)).map_err(|_| Fail(400, "log-folder".into()))?;
        }
        self.work(|c| { crate::set(c, "logFiles", &v.to_string())?; self.note(c, who, "logfiles-changed", &format!("on={} minutes={} megabytes={} keep={}", v["on"], v["minutes"], v["megabytes"], v["keep"])) })?;
        self.logfile_state()
    }
    pub(crate) fn logfiles_tick(&self) {
        let Ok((v, at)) = self.work(|c| Ok((self.logfile_settings(c)?, serde_json::from_str::<Value>(&db::setting(c, "logFilesAt")?).unwrap_or_default()))) else { return };
        if v["on"] != true || now() - at["tried"].as_i64().unwrap_or(0) < v["minutes"].as_i64().unwrap_or(60) * 60_000 { return }
        if let Err(Fail(_, e)) = self.logfiles_write() { eprintln!("log files: {e}") }
    }
    /// Everything that came since the last time. Remembered only after it is in the file: rather a
    /// line twice than one missing.
    pub(crate) fn logfiles_write(&self) -> Result<Value, Fail> {
        let _one = self.writing.lock().unwrap_or_else(|e| e.into_inner());
        let (v, mut at) = self.work(|c| Ok((self.logfile_settings(c)?, serde_json::from_str::<Value>(&db::setting(c, "logFilesAt")?).unwrap_or(json!({})))))?;
        let folder = self.log_folder(&v);
        let day = chrono::Local::now().format("%Y%m%d").to_string();
        let remember = |at: &Value| self.work(|c| crate::set(c, "logFilesAt", &at.to_string()));
        at["tried"] = json!(now());
        for (i, (kind, _, sql)) in KINDS.iter().enumerate() {
            if !v["kinds"].as_array().is_some_and(|a| a.iter().any(|x| x == kind)) { continue }
            loop {
                let rows = self.work(|c| Ok(db::rows(c, sql, params![at[*kind].as_i64().unwrap_or(0)])?))?;
                let Some(last) = rows.last().map(|r| r["id"].clone()) else { break };
                let lines: Vec<String> = rows.iter().map(|r| { let c: Vec<String> = ORDER[i].iter().map(|k| match &r[*k] { Value::String(s) => s.clone(), Value::Null => String::new(), x => x.to_string() }).collect(); line(&c.iter().map(String::as_str).collect::<Vec<_>>()) }).collect();
                if let Err(e) = self.log_files(&v, &folder, i).append(&day, &lines) { at["problem"] = json!(e.to_string()); remember(&at)?; return fail(500, "log-folder") }
                at[*kind] = last;
                remember(&at)?;
            }
        }
        at["problem"] = Value::Null;
        at["last"] = json!(crate::local_time());
        remember(&at)?;
        self.logfile_state()
    }
}
