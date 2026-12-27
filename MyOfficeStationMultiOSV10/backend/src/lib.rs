//! MyOfficeStation's server. It has an API for the front ends and a port for terminals; it shows
//! nothing itself. Cameras are programs or devices of their own, reached by ONVIF.
pub mod api;
pub mod assistant;
mod attendance;
mod audit;
mod bundle;
mod departments;
mod faces;
mod logfiles;
mod people;
pub mod cameras;
pub mod db;
pub mod demo;
mod directory;
mod doors;
pub mod genetec;
mod passes;
mod plans;
mod recording;
mod rules;
mod search;
pub use ::terminal::words as push;
pub mod secret;
pub mod terminal;
mod visitors;
mod virtuals;
mod zones;

use db::Db;
use net::http;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// An HTTP status and a reason (a word the page knows, or plain text).
#[derive(Debug, Clone, PartialEq)]
pub struct Fail(pub u16, pub String);
pub(crate) fn fail<T>(status: u16, why: &str) -> Result<T, Fail> {
    Err(Fail(status, why.into()))
}

pub const OFFLINE_AFTER: i64 = 60_000;
/// Where the front ends ask.
pub const API_PORT: u16 = 8717;
/// Where terminals connect.
pub const TERMINAL_PORT: u16 = 8718;

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
pub fn local_time() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

pub struct Station {
    pub(crate) folder: PathBuf,
    me: Weak<Station>,
    db: Mutex<Db>,
    pub(crate) vault: secret::Vault,
    version: Mutex<u64>,
    wake: Condvar,
    pub(crate) tries: Mutex<HashMap<String, (u32, i64)>>,
    pub(crate) virtuals: Mutex<HashMap<String, Arc<virtuals::Virtual>>>,
    pub(crate) terminals: Mutex<Option<http::Listener>>,
    pub(crate) taking: AtomicUsize,
    /// Who was just let in and whose event has not come yet (by number), and which door that opens.
    pub(crate) pending: Mutex<HashMap<String, i64>>,
    pub(crate) opening: Mutex<HashMap<i64, i64>>,
    pub(crate) waiting: doors::Waiting,
    /// The version the automatic rules have seen, and when each last did something at a door.
    pub(crate) ruled: AtomicU64,
    pub(crate) rested: Mutex<HashMap<(i64, i64), i64>>,
    pub(crate) directory_at: Mutex<i64>,
    pub(crate) recording: Mutex<recording::Recorders>,
    pub(crate) looking: Mutex<faces::Looking>,
    /// One writer of the log files at a time.
    pub(crate) writing: Mutex<()>,
    pub(crate) search: Mutex<Arc<net::search::Search>>,
    /// Encryption of the terminals' port and of the API's.
    pub(crate) secure: (net::tls::Shared, net::tls::Shared),
}

impl Station {
    /// Opens the data folder, making it when there is none. Which databases: `databases`, else
    /// what the settings page wrote (station.json, encrypted), else SQLite in the folder.
    pub fn open(folder: &Path, databases: Vec<String>) -> Result<Arc<Station>, String> {
        std::fs::create_dir_all(folder).map_err(|e| format!("{}: {e}", folder.display()))?;
        let vault = secret::Vault::open(&folder.join("station.key")).map_err(|e| e.to_string())?;
        let databases = if databases.is_empty() { api::saved_databases(folder, &vault)? } else { databases };
        let db = Db::open(folder, databases)?;
        let s = Arc::new_cyclic(|me| Station { folder: folder.into(), me: me.clone(), db: Mutex::new(db), vault, version: Mutex::new(1), wake: Condvar::new(), tries: Mutex::default(), virtuals: Mutex::default(), terminals: Mutex::new(None), taking: AtomicUsize::new(0), pending: Mutex::default(), opening: Mutex::default(), waiting: Default::default(), ruled: AtomicU64::new(0), rested: Mutex::default(), directory_at: Mutex::new(0), recording: Mutex::default(), looking: Mutex::default(), writing: Mutex::default(), search: Mutex::default(), secure: Default::default() });
        s.certificate_open()?;
        let fresh = s.work(|c| Ok(db::number(c, "SELECT count(*) FROM operators", ())?)).map_err(|e| e.1)? == 0;
        let hash = if fresh { secret::hash_password("admin") } else { String::new() };
        s.work(|c| {
            if fresh { s.first_account(c, &hash)? }
            if db::number(c, "SELECT count(*) FROM schedules", ())? == 0 {
                let day = r#"[["00:00","23:59"]]"#;
                c.execute("INSERT INTO schedules (id, name, days) VALUES (?1, 'always', ?2)", params![c.next("schedules")?, format!("[{}]", [day; 7].join(","))])?;
            }
            for (k, v) in [("eventDays", "365"), ("photoDays", "30"), ("visitorDays", "30"), ("recordDays", "14"), ("recordGb", "20"), ("auditDays", "0"), ("logDays", "365")] {
                if db::setting(c, k)?.is_empty() { self::set(c, k, v)? }
            }
            s.master_open(c)?;
            s.departments_open(c)
        }).map_err(|e| e.1)?;
        s.every(Duration::from_secs(1), |s| s.faces_tick());
        s.every(Duration::from_secs(5), |s| s.logfiles_tick());
        s.every(Duration::from_secs(3600), |s| if let Err(Fail(_, e)) = s.tidy() { eprintln!("tidying: {e}") });
        s.every(Duration::from_millis(400), |s| db::follow_all(&s.db, &|| s.changed()));
        s.every(Duration::from_millis(1500), |s| s.genetec_send());
        s.genetec_hear();
        s.every(Duration::from_secs(20), |s| s.visitors_end());
        s.every(Duration::from_secs(2), |s| s.recorders());
        s.every(Duration::from_secs(2), |s| s.doors_tick());
        s.every(Duration::from_millis(300), |s| s.rules_run());
        s.every(Duration::from_millis(1500), |s| s.outbox_send());
        s.every(Duration::from_secs(60), |s| s.directory_tick());
        Ok(s)
    }
    fn every(&self, pause: Duration, work: impl Fn(&Station) + Send + 'static) {
        let me = self.me.clone();
        std::thread::spawn(move || while let Some(s) = me.upgrade() { work(&s); drop(s); std::thread::sleep(pause) });
    }

    /// Lets terminals in and starts the virtual ones. Answers the port.
    pub fn listen(&self, host: &str, port: u16) -> Result<u16, String> {
        let weak = self.me.clone();
        let l = http::start_secure(host, port, Arc::new(move |r| match weak.upgrade() {
            Some(s) => s.terminal(&r),
            None => http::Response::text(500, "closing"),
        }), self.secure.0.clone())
        .map_err(|e| format!("port {port}: {e}"))?;
        let port = l.port;
        *self.terminals.lock().unwrap_or_else(|e| e.into_inner()) = Some(l);
        self.start_virtuals().map_err(|e| e.1)?;
        Ok(port)
    }
    pub fn terminal_port(&self) -> Option<u16> {
        self.terminals.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|l| l.port)
    }
    /// All of `f` or nothing, in the database.
    pub(crate) fn work<T>(&self, f: impl Fn(&Db) -> Result<T, Fail>) -> Result<T, Fail> {
        self.db.lock().unwrap_or_else(|e| e.into_inner()).work(&f)
    }
    pub(crate) fn database<T>(&self, f: impl FnOnce(&mut Db) -> T) -> T {
        f(&mut self.db.lock().unwrap_or_else(|e| e.into_inner()))
    }
    pub(crate) fn changed(&self) {
        *self.version.lock().unwrap_or_else(|e| e.into_inner()) += 1;
        self.wake.notify_all();
    }
    /// Waits until something is newer than `since`, at most for `most`.
    pub(crate) fn newer(&self, since: u64, most: Duration) -> u64 {
        let v = self.version.lock().unwrap_or_else(|e| e.into_inner());
        *self.wake.wait_timeout_while(v, most, |v| *v == since).unwrap_or_else(|e| e.into_inner()).0
    }

    pub(crate) fn note(&self, c: &Db, who: &str, action: &str, detail: &str) -> Result<(), Fail> {
        let detail: String = detail.chars().take(250).collect();
        c.execute("INSERT INTO audit (id, at, operator, action, detail) VALUES (?1, ?2, ?3, ?4, ?5)", params![c.next("audit")?, local_time(), who, action, detail])?;
        Ok(())
    }

    /// Old events go; so do old pictures at doors, and the photos of people whose time ended that
    /// long ago. 0 days: that kind is kept for ever.
    pub fn tidy(&self) -> Result<(), Fail> {
        self.tidy_recordings()?;
        self.work(|c| {
            let before = |k: &str| -> Result<Option<String>, Fail> { let n = db::setting(c, k)?.parse::<i64>().unwrap_or(0); Ok((n > 0).then(|| (chrono::Local::now() - chrono::Duration::days(n)).format("%Y-%m-%d").to_string())) };
            if let Some(day) = before("eventDays")? { c.execute("DELETE FROM events WHERE at < ?1", [day])?; }
            c.execute("DELETE FROM sessions WHERE expires < ?1", [now()])?;
            c.execute("DELETE FROM commands WHERE state IN ('done', 'failed') AND created < ?1", [now() - 7 * 86_400_000])?;
            c.execute("DELETE FROM outbox WHERE state <> 'waiting' AND at < ?1", [(chrono::Local::now() - chrono::Duration::days(14)).format("%Y-%m-%d").to_string()])?;
            if let Some(day) = before("visitorDays")? { c.execute("DELETE FROM visitors WHERE state <> 'in' AND ends < ?1", [day])?; }
            self.tidy_logs(c)?;
            let Some(day) = before("photoDays")? else { return Ok(()) };
            c.execute("UPDATE events SET picture = NULL WHERE picture IS NOT NULL AND at < ?1", [day.clone()])?;
            for u in db::rows(c, "SELECT id, pin FROM people WHERE photo IS NOT NULL AND ends <> '' AND ends < ?1", [day])? {
                c.execute("UPDATE people SET photo = NULL, features = NULL, face_state = '', consent = NULL WHERE id = ?1", [u["id"].as_i64()])?;
                self.remove_everywhere(c, u["pin"].as_str().unwrap_or(""))?;
                self.note(c, "-", "photo-expired", u["pin"].as_str().unwrap_or(""))?;
            }
            Ok(())
        })
    }

    // ───────────── bringing people to the terminals

    pub(crate) fn queue(&self, c: &Db, sn: &str, topic: &str, text: &str) -> Result<(), Fail> {
        c.execute("INSERT INTO commands (id, sn, topic, body, state, tries, sent, created) VALUES (?1, ?2, ?3, ?4, 'queued', 0, 0, ?5)", params![c.next("commands")?, sn, topic, text, now()])?;
        Ok(())
    }

    pub(crate) fn person(&self, c: &Db, id: i64) -> Result<Option<push::Person>, Fail> {
        let Some(u) = db::row(c, "SELECT pin, name, card, starts, ends FROM people WHERE id = ?1", [id])? else { return Ok(None) };
        let sealed = db::blob(c, "SELECT password FROM people WHERE id = ?1", [id])?;
        let password = sealed.and_then(|b| self.vault.unlock(&b)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
        let t = |k: &str| u[k].as_str().unwrap_or("").to_string();
        let day = |k: &str| Some(t(k).replace('-', "")).filter(|d| !d.is_empty()).unwrap_or_else(|| "0".into());
        Ok(Some(push::Person { pin: t("pin"), name: t("name"), card: t("card"), password, start: day("starts"), end: day("ends") }))
    }
    pub(crate) fn photo(&self, c: &Db, id: i64) -> Result<Option<(String, String)>, Fail> {
        use base64::Engine;
        let Some(p) = db::row(c, "SELECT pin FROM people WHERE id = ?1", [id])? else { return Ok(None) };
        let b = db::blob(c, "SELECT photo FROM people WHERE id = ?1", [id])?.and_then(|b| self.vault.unlock(&b));
        Ok(b.map(|b| (p["pin"].as_str().unwrap_or("").to_string(), base64::engine::general_purpose::STANDARD.encode(b))))
    }

    /// Which doors of a terminal somebody may use, by schedule.
    pub(crate) fn rights(&self, c: &Db, sn: &str, user: i64) -> Result<BTreeMap<i64, u32>, Fail> {
        let mut out = BTreeMap::new();
        let sql = "SELECT DISTINCT gd.schedule, d.number FROM person_groups ug JOIN people u ON u.id = ug.person JOIN group_doors gd ON gd.grp = ug.grp JOIN doors d ON d.id = gd.door WHERE ug.person = ?1 AND d.sn = ?2 AND u.active = 1";
        for r in db::rows(c, sql, params![user, sn])? {
            *out.entry(r["schedule"].as_i64().unwrap_or(1)).or_insert(0) |= 1u32 << (r["number"].as_u64().unwrap_or(1) - 1).min(31);
        }
        Ok(out)
    }

    pub(crate) fn sync_user(&self, c: &Db, id: i64) -> Result<(), Fail> {
        for d in db::rows(c, "SELECT sn, kind FROM devices WHERE approved = 1", ())? {
            self.sync_user_on(c, d["sn"].as_str().unwrap_or(""), d["kind"].as_str().unwrap_or(""), id)?;
        }
        Ok(())
    }
    pub(crate) fn sync_user_on(&self, c: &Db, sn: &str, kind: &str, id: i64) -> Result<(), Fail> {
        let Some(u) = db::row(c, "SELECT pin, CASE WHEN photo IS NULL THEN 0 ELSE 1 END AS face, CASE WHEN face_state = 'ok' THEN 1 ELSE 0 END AS known FROM people WHERE id = ?1", [id])? else { return Ok(()) };
        let pin = u["pin"].as_str().unwrap_or("");
        // Our own terminals take the numbers of a face as they are.
        let known = u["known"] == 1 && db::number(c, "SELECT count(*) FROM devices WHERE sn = ?1 AND fast = 1", [sn])? > 0;
        let rights = self.rights(c, sn, id)?;
        if rights.is_empty() {
            return self.remove_from(c, sn, kind, pin);
        }
        let topic = format!("user:{pin}");
        // What waits is out of date.
        c.execute("DELETE FROM commands WHERE sn = ?1 AND topic = ?2 AND state = 'queued'", params![sn, &topic])?;
        c.execute("DELETE FROM device_people WHERE sn = ?1 AND pin = ?2", params![sn, pin])?;
        c.execute("INSERT INTO device_people (sn, pin) VALUES (?1, ?2)", params![sn, pin])?;
        self.queue(c, sn, &topic, &format!("@user:{id}"))?;
        if kind == "acc" {
            self.queue(c, sn, &topic, &format!("DATA DELETE userauthorize Pin={pin}"))?;
            for (tz, doors) in rights {
                self.queue(c, sn, &topic, &push::authorize(pin, tz, doors))?;
            }
            if u["face"] != 1 && !known {
                self.queue(c, sn, &topic, &format!("DATA DELETE biophoto PIN={pin}"))?;
            }
        }
        if known {
            self.queue(c, sn, &topic, &format!("@print:{id}"))?;
        } else if u["face"] == 1 {
            self.queue(c, sn, &topic, &format!("@photo:{id}"))?;
        }
        Ok(())
    }
    pub(crate) fn remove_from(&self, c: &Db, sn: &str, kind: &str, pin: &str) -> Result<(), Fail> {
        let topic = format!("user:{pin}");
        c.execute("DELETE FROM commands WHERE sn = ?1 AND topic = ?2 AND state = 'queued'", params![sn, &topic])?;
        if c.execute("DELETE FROM device_people WHERE sn = ?1 AND pin = ?2", params![sn, pin])? > 0 {
            for t in push::delete_user(kind, pin) {
                self.queue(c, sn, &topic, &t)?;
            }
        }
        Ok(())
    }
    pub(crate) fn remove_everywhere(&self, c: &Db, pin: &str) -> Result<(), Fail> {
        for d in db::rows(c, "SELECT sn, kind FROM devices WHERE approved = 1", ())? {
            self.remove_from(c, d["sn"].as_str().unwrap_or(""), d["kind"].as_str().unwrap_or(""), pin)?;
        }
        Ok(())
    }

    /// Everything a terminal should know: its schedules, then everybody.
    pub(crate) fn sync_device(&self, c: &Db, sn: &str) -> Result<(), Fail> {
        let kind = db::row(c, "SELECT kind, fast FROM devices WHERE sn = ?1 AND approved = 1", [sn])?.ok_or(Fail(404, "missing".into()))?;
        let (kind, fast) = (kind["kind"].as_str().unwrap_or("").to_string(), kind["fast"] == 1);
        if fast {
            // It fetches everybody in one go, and forgets whoever is not among them.
            c.execute("DELETE FROM commands WHERE sn = ?1 AND state = 'queued' AND (topic IN ('schedules', 'everybody') OR topic LIKE 'user:%')", [sn])?;
            c.execute("DELETE FROM device_people WHERE sn = ?1", [sn])?;
            c.execute("INSERT INTO device_people (sn, pin) SELECT DISTINCT d.sn, u.pin FROM people u JOIN person_groups ug ON ug.person = u.id JOIN group_doors gd ON gd.grp = ug.grp JOIN doors d ON d.id = gd.door WHERE d.sn = ?1 AND u.active = 1", [sn])?;
            return self.queue(c, sn, "everybody", "MOF FETCH");
        }
        if kind == "acc" {
            c.execute("DELETE FROM commands WHERE sn = ?1 AND topic = 'schedules' AND state = 'queued'", [sn])?;
            for s in db::rows(c, "SELECT id, days FROM schedules", ())? {
                let days: Vec<Vec<(String, String)>> = serde_json::from_str(s["days"].as_str().unwrap_or("[]")).unwrap_or_default();
                self.queue(c, sn, "schedules", &push::timezone(s["id"].as_i64().unwrap_or(1), &days))?;
            }
        }
        for u in db::rows(c, "SELECT id FROM people", ())? {
            self.sync_user_on(c, sn, &kind, u["id"].as_i64().unwrap_or(0))?;
        }
        Ok(())
    }
}

pub(crate) fn set(c: &Db, name: &str, value: &str) -> Result<(), Fail> {
    c.execute("DELETE FROM settings WHERE name = ?1", [name])?;
    c.execute("INSERT INTO settings (name, value) VALUES (?1, ?2)", [name, value])?;
    Ok(())
}

/// The API for the front ends: JSON in, JSON out.
pub fn serve(station: Arc<Station>, host: &str, port: u16) -> std::io::Result<http::Listener> {
    let secure = station.secure.1.clone();
    http::start_secure(host, port, Arc::new(move |r| {
        let Some(p) = r.path.strip_prefix("api/") else { return http::Response::text(404, "This is the server of MyOfficeStation: it answers under /api/. Open the page with myofficestation-web.") };
        let body = if r.body.is_empty() { serde_json::Value::Null } else { serde_json::from_slice(&r.body).unwrap_or(serde_json::Value::Null) };
        let token = r.header("authorization").strip_prefix("Bearer ").unwrap_or("");
        let (status, v) = match station.api(&r.method, p, &r.query, &body, token) {
            Ok(v) => (200, v),
            Err(Fail(s, e)) => (s, serde_json::json!({ "error": e })),
        };
        http::Response::new(status, "application/json", v.to_string())
    }), secure)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_is_too_old_goes() {
        let d = tempfile::tempdir().unwrap();
        let s = Station::open(d.path(), vec![]).unwrap();
        s.demo("x", false).unwrap();
        let old = (chrono::Local::now() - chrono::Duration::days(6)).format("%Y-%m-%d").to_string();
        let ended = (chrono::Local::now() - chrono::Duration::days(9)).format("%Y-%m-%d").to_string();
        s.work(|c| {
            c.execute("UPDATE events SET picture = ?1", [vec![1u8]])?;
            c.execute("UPDATE people SET photo = ?1", [vec![1u8]])?;
            c.execute("UPDATE people SET ends = ?1 WHERE pin = '1001'", [ended.clone()])?;
            Ok(())
        }).unwrap();
        let count = |what: &str| s.work(|c| Ok(db::number(c, &format!("SELECT count(*) FROM {what}"), ())?)).unwrap();
        let keep = |events: &str, photos: &str| { s.work(|c| { set(c, "eventDays", events)?; set(c, "photoDays", photos) }).unwrap(); s.tidy().unwrap() };
        let (events, photos) = (count("events"), count("people WHERE photo IS NOT NULL"));
        assert!(count(&format!("events WHERE at < '{old}'")) > 0);

        keep("0", "0");
        assert_eq!((count("events"), count("events WHERE picture IS NOT NULL"), count("people WHERE photo IS NOT NULL")), (events, events, photos), "0 keeps everything");
        keep("0", "6");
        assert_eq!(count("events"), events);
        assert_eq!(count(&format!("events WHERE picture IS NOT NULL AND at < '{old}'")), 0);
        assert!(count("events WHERE picture IS NOT NULL") > 0);
        assert_eq!(count("people WHERE photo IS NOT NULL"), photos - 1);
        keep("6", "6");
        assert_eq!(count(&format!("events WHERE at < '{old}'")), 0);
        assert!(count("events") > 0);
    }
}
