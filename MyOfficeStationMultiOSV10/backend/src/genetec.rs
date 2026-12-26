//! Events for Genetec Security Center, through its Web SDK: each becomes a custom event on the
//! entity a door is matched with, and a bookmark on a camera there. People can be sent as cardholders.
//! What was not sent yet is sent later, in order. The other way round, events of the matched doors
//! and alarms there are heard (`genetec_hear`) and become events here.
use crate::zones::Own;
use crate::{db, fail, Fail, Station};
use base64::Engine;
use serde_json::{json, Map, Value};
use std::time::Duration;

/// A value inside a request's `q=`: the characters that divide it are taken out, the rest is encoded.
fn word(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).map(|c| if ",()@={}/\\".contains(c) { ' ' } else { c }).collect::<String>().trim().bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.:".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}
fn id_ok(s: &str) -> bool { s.len() == 36 && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') }

/// What is heard from there unless something else is entered: names of its EventType list.
const TYPES: &str = "AccessGranted, AccessRefused";

pub struct Link { base: String, auth: String, any: bool }
impl Link {
    fn ask(&self, method: &str, what: &str) -> Result<Value, String> {
        let r = net::client::ask(method, &format!("{}/{what}", self.base), &[("Authorization", &self.auth), ("Accept", "text/json")], &[], Duration::from_secs(20), self.any)?;
        match r.status { 200 => {} 401 | 403 => return Err("genetec-refused".into()), s => return Err(format!("HTTP {s}")) }
        // Failures come with 200 as well: the answer itself tells.
        let v: Value = serde_json::from_slice(&r.body).map_err(|_| "not a Web SDK".to_string())?;
        match v["Rsp"]["Status"].as_str() {
            Some("Ok" | "Partial") => Ok(v["Rsp"]["Result"].clone()),
            _ => Err(v["Rsp"]["Result"]["Message"].as_str().unwrap_or("refused").to_string()),
        }
    }
}

impl Station {
    pub(crate) fn sealed(&self, c: &db::Db, name: &str) -> Result<String, Fail> {
        let b = base64::engine::general_purpose::STANDARD.decode(db::setting(c, name)?).unwrap_or_default();
        Ok(self.vault.unlock(&b).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default())
    }
    pub(crate) fn seal(&self, c: &db::Db, name: &str, v: &str) -> Result<(), Fail> {
        crate::set(c, name, &base64::engine::general_purpose::STANDARD.encode(self.vault.lock(v.as_bytes())))
    }
    pub(crate) fn genetec_settings(&self) -> Result<Value, Fail> {
        self.work(|c| {
            let mut v: Value = serde_json::from_str(&db::setting(c, "genetec")?).unwrap_or(json!({ "enabled": false, "url": "", "user": "", "appId": "", "trust": false, "events": {}, "doors": {}, "hear": false, "types": TYPES }));
            v["hasPassword"] = json!(!db::setting(c, "genetecPassword")?.is_empty());
            v["waiting"] = json!(if v["enabled"] == true { db::number(c, "SELECT count(*) FROM events WHERE id > ?1", [db::setting(c, "genetecLast")?.parse::<i64>().unwrap_or(0)])? } else { 0 });
            v["problem"] = json!(db::setting(c, "genetecProblem")?);
            v["hearing"] = json!(db::setting(c, "genetecHearing")?);
            Ok(v)
        })
    }
    pub(crate) fn genetec_save(&self, b: &Value) -> Result<Value, Fail> {
        let doors: Map<String, Value> = b["doors"].as_object().into_iter().flatten().map(|(k, v)| (k.clone(), json!({ "entity": v["entity"].as_str().unwrap_or("").trim(), "camera": v["camera"].as_str().unwrap_or("").trim() }))).collect();
        if doors.values().flat_map(|d| [&d["entity"], &d["camera"]]).any(|g| g != "" && !id_ok(g.as_str().unwrap_or(""))) { return fail(400, "bad-guid") }
        let url = b["url"].as_str().unwrap_or("").trim().trim_end_matches('/');
        let types: Vec<&str> = b["types"].as_str().unwrap_or(TYPES).split([',', ' ', '\n']).map(str::trim).filter(|t| !t.is_empty()).collect();
        if types.iter().any(|t| !t.bytes().all(|x| x.is_ascii_alphanumeric())) { return fail(400, "bad-types") }
        if b["enabled"] == true && !url.starts_with("http") { return fail(400, "bad-address") }
        let v = json!({ "enabled": b["enabled"] == true, "url": url, "user": b["user"], "appId": b["appId"], "trust": b["trust"] == true, "events": { "granted": b["events"]["granted"].as_i64().unwrap_or(0), "denied": b["events"]["denied"].as_i64().unwrap_or(0), "alarm": b["events"]["alarm"].as_i64().unwrap_or(0) }, "doors": doors, "hear": b["hear"] == true, "types": types.join(", ") });
        self.work(|c| {
            let was: Value = serde_json::from_str(&db::setting(c, "genetec")?).unwrap_or_default();
            // From now on, not everything that ever happened.
            if v["enabled"] == true && was["enabled"] != true { crate::set(c, "genetecLast", &db::number(c, "SELECT max(id) FROM events", ())?.to_string())? }
            // A password belongs to its address.
            if was["url"] != v["url"] { crate::set(c, "genetecPassword", "")? }
            if let Some(p) = b["password"].as_str().filter(|p| !p.is_empty()) { self.seal(c, "genetecPassword", p)? }
            for k in ["genetecProblem", "genetecHearing"] { crate::set(c, k, "")? }
            crate::set(c, "genetec", &v.to_string())
        })?;
        Ok(Value::Null)
    }
    fn genetec_link(&self, v: &Value) -> Result<Link, Fail> {
        let password = self.work(|c| self.sealed(c, "genetecPassword"))?;
        let t = |k: &str| v[k].as_str().unwrap_or("");
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("{};{}:{password}", t("user"), t("appId")));
        Ok(Link { base: t("url").into(), auth: format!("Basic {auth}"), any: v["trust"] == true })
    }
    /// Signs in and lists the doors and cameras there, to match them with ours.
    pub(crate) fn genetec_entities(&self) -> Result<Value, Fail> {
        let l = self.genetec_link(&self.genetec_settings()?)?;
        let bad = |e: String| Fail(502, e);
        l.ask("GET", "").map_err(bad)?;
        let list = |kind: &str| -> Result<Vec<Value>, Fail> { Ok(l.ask("GET", &format!("report/EntityConfiguration?q=EntityTypes@{kind},Page=1,PageSize=500,ReturnFields@Name")).map_err(bad)?.as_array().into_iter().flatten().map(|e| json!({ "id": e["Guid"], "name": e["Name"] })).collect()) };
        Ok(json!({ "doors": list("Door")?, "cameras": list("Camera")? }))
    }
    /// People who are not there yet become cardholders.
    pub(crate) fn genetec_people(&self) -> Result<Value, Fail> {
        let l = self.genetec_link(&self.genetec_settings()?)?;
        let (people, mut known) = self.work(|c| Ok((db::rows(c, "SELECT pin, name FROM people WHERE active = 1 AND visitor IS NULL ORDER BY id", ())?, serde_json::from_str::<Map<String, Value>>(&db::setting(c, "genetecPeople")?).unwrap_or_default())))?;
        let mut n = 0;
        for p in people {
            let (pin, name) = (p["pin"].as_str().unwrap_or(""), p["name"].as_str().unwrap_or(""));
            if known.contains_key(pin) { continue }
            let (first, last) = name.split_once(' ').unwrap_or((name, pin));
            let r = l.ask("POST", &format!("entity?q=entity=NewEntity(Cardholder),Name={},FirstName={},LastName={},Guid", word(name), word(first), word(last))).map_err(|e| Fail(502, e))?;
            known.insert(pin.into(), r["Guid"].clone());
            n += 1;
            self.work(|c| crate::set(c, "genetecPeople", &Value::Object(known.clone()).to_string()))?;
        }
        Ok(json!({ "sent": n }))
    }

    pub(crate) fn genetec_send(&self) {
        let Ok(v) = self.genetec_settings() else { return };
        if v["enabled"] != true || v["waiting"] == 0 { return }
        let r = (|| -> Result<(), Fail> {
            let l = self.genetec_link(&v)?;
            let all = self.work(|c| Ok(db::rows(c, "SELECT e.id, e.at, e.name, e.pin, e.door, e.class, e.event, d.id AS place FROM events e LEFT JOIN doors d ON d.sn = e.sn AND d.name = e.door WHERE e.id > ?1 ORDER BY e.id LIMIT 20", [db::setting(c, "genetecLast")?.parse::<i64>().unwrap_or(0)])?))?;
            for e in all {
                let t = |k: &str| e[k].as_str().unwrap_or("");
                let to = &v["doors"][e["place"].as_i64().unwrap_or(0).to_string()];
                let (kind, entity, camera) = (v["events"][t("class")].as_i64().unwrap_or(0), to["entity"].as_str().unwrap_or(""), to["camera"].as_str().unwrap_or(""));
                let who = if t("name").is_empty() { t("pin") } else { t("name") };
                let what = word(&format!("{} {} {who}", t("door"), t("class")));
                let bad = |e: String| Fail(502, e);
                if kind > 0 && !entity.is_empty() { l.ask("POST", &format!("events/RaiseCustomEvent/{kind}/{entity}/{what}")).map_err(bad)?; }
                if t("class") != "info" && !camera.is_empty() {
                    let at = chrono::NaiveDateTime::parse_from_str(t("at"), "%Y-%m-%d %H:%M:%S").ok().and_then(|n| n.and_local_timezone(chrono::Local).earliest()).map(|n| n.to_utc().format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default();
                    l.ask("POST", &format!("action?q=AddCameraBookmark({camera},{at},{what})")).map_err(bad)?;
                }
                self.work(|c| crate::set(c, "genetecLast", &e["id"].to_string()))?;
            }
            Ok(())
        })();
        let problem = r.err().map(|e| e.1).unwrap_or_default();
        if v["problem"] != problem.as_str() { let _ = self.work(|c| crate::set(c, "genetecProblem", &problem)); self.changed() }
        if !problem.is_empty() { std::thread::sleep(Duration::from_secs(5)) }
    }

    /// Follows the other system's events for as long as the settings want it.
    pub(crate) fn genetec_hear(&self) {
        let me = self.me.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(1500));
            let Some(s) = me.upgrade() else { return };
            let Ok(v) = s.genetec_settings() else { continue };
            if v["enabled"] != true || v["hear"] != true { continue }
            let plan = s.genetec_subscribe(&v);
            // While it listens, the server may close.
            drop(s);
            let r = plan.and_then(|(l, url)| {
                let mut part = String::new();
                let (mut asked, mut told) = (std::time::Instant::now(), false);
                net::client::listen(&url, &[("Authorization", &l.auth), ("Accept", "text/json")], Duration::from_secs(600), l.any, &mut |line| {
                    let Some(s) = me.upgrade() else { return false };
                    if !told { told = true; s.genetec_hearing("on") }
                    if line.starts_with("--") || line.to_ascii_lowercase().starts_with("content-") || part.len() > 1 << 20 { part.clear(); }
                    else { part += line; }
                    if let Some(e) = Some(&part).filter(|p| p.ends_with('}')).and_then(|p| serde_json::from_str::<Value>(p).ok()) { part.clear(); s.genetec_heard(&e["Rsp"]["Result"], &v); }
                    // Other settings: begin anew.
                    if asked.elapsed() < Duration::from_secs(3) { return true }
                    asked = std::time::Instant::now();
                    s.genetec_settings().is_ok_and(|n| ["enabled", "hear", "types", "doors", "url", "user", "appId", "trust"].iter().all(|k| n[*k] == v[*k]))
                }).and_then(|(status, _)| if status == 200 { Ok(()) } else { Err(format!("HTTP {status}")) })
            });
            if let Err(e) = r { if let Some(s) = me.upgrade() { s.genetec_hearing(&e) } std::thread::sleep(Duration::from_secs(5)) }
        });
    }
    fn genetec_hearing(&self, is: &str) {
        let r = self.work(|c| { if db::setting(c, "genetecHearing")? == is { return Ok(false) } crate::set(c, "genetecHearing", is)?; Ok(true) });
        if r == Ok(true) { self.changed() }
    }
    /// Says what is to be heard and finds out where: the Web SDK sends its events from another port.
    fn genetec_subscribe(&self, v: &Value) -> Result<(Link, String), String> {
        let l = self.genetec_link(v).map_err(|e| e.1)?;
        let ids: Vec<&str> = v["doors"].as_object().into_iter().flatten().flat_map(|(_, d)| [&d["entity"], &d["camera"]]).filter_map(|x| x.as_str()).filter(|x| !x.is_empty()).collect();
        let types: Vec<&str> = v["types"].as_str().unwrap_or("").split(", ").filter(|t| !t.is_empty()).collect();
        for some in ids.iter().flat_map(|i| types.iter().map(move |t| format!("event({i},{t})"))).collect::<Vec<_>>().chunks(20) { l.ask("GET", &format!("events/subscribe?q={}", some.join(",")))?; }
        l.ask("POST", "events/alarmMonitoring/on")?;
        let (first, head) = (format!("{}/events", l.base), [("Authorization", l.auth.as_str())]);
        // Its headers alone matter: whether it sends us elsewhere.
        let (status, to) = net::client::listen(&first, &head, Duration::from_secs(20), l.any, &mut |_| false)?;
        let host = |u: &str| u.split_once("://").map_or(u, |x| x.1).split('/').next().unwrap_or("").rsplit_once(':').map_or(String::new(), |x| x.0.to_ascii_lowercase());
        match status {
            200 => Ok((l, first)),
            301 | 302 | 307 | 308 => {
                // It calls itself localhost. The password goes to no other computer than the one entered.
                let own = host(&l.base);
                let to = if host(&to) == "localhost" { to.replacen("localhost", &own, 1) } else { to };
                if host(&to) != own || (l.base.starts_with("https") && !to.starts_with("https")) { return Err("the events are at another server".into()) }
                Ok((l, to))
            }
            401 | 403 => Err("genetec-refused".into()),
            s => Err(format!("HTTP {s}")),
        }
    }
    fn genetec_heard(&self, e: &Value, v: &Value) {
        let g = |x: &Value| x.as_str().unwrap_or("").to_ascii_lowercase();
        let alarm = &e["AlarmTriggered"];
        let (code, id, what) = if alarm.is_object() { (crate::push::own::OTHER_ALARM, g(&alarm["SourceGuid"]), alarm["SourceName"].as_str().unwrap_or("").to_string()) } else { (crate::push::own::OTHER_SYSTEM, g(&e["SourceGuid"]), e["EventType"].as_str().unwrap_or("").to_string()) };
        if !alarm.is_object() && what.is_empty() { return }
        let ours = v["doors"].as_object().into_iter().flatten().find(|(_, d)| !id.is_empty() && (g(&d["entity"]) == id || g(&d["camera"]) == id)).and_then(|(k, _)| k.parse::<i64>().ok()).unwrap_or(0);
        let r = self.work(|c| {
            let door = db::row(c, "SELECT name FROM doors WHERE id = ?1", [ours])?.and_then(|d| d["name"].as_str().map(String::from)).unwrap_or_default();
            self.own_event(c, &Own { code, device: "Genetec", door: &door, pin: "", name: "", note: &crate::push::safe(&what) })
        });
        if r.is_ok() { self.changed() }
    }
}

#[cfg(test)]
#[test]
fn words_cannot_change_the_request() {
    assert_eq!(word("Kim),Name=(x"), "Kim%20%20Name%20%20x");
    assert_eq!(word("문"), "%EB%AC%B8");
}
