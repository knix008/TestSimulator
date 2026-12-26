//! What happens by itself: when an event of a kind comes from a door at a time, then mails, calls to
//! other systems, doors, guards or alarms. Events are read in their order from the database, so none
//! is missed; doors move only for what happens now. What goes out waits in `outbox` until it is through.
use crate::db::{self, Db};
use crate::zones::{has, list, open_now, t, zones};
use crate::{fail, local_time, now, params, push, Fail, Station};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::time::Duration;

const DOES: [&str; 8] = ["mail", "hook", "open", "lock", "unlock", "arm", "disarm", "fire"];
const MOST_TRIES: i64 = 6;
/// A door that opens because of something long ago would be a danger.
const FRESH: i64 = 120;

fn mail_ok(a: &str) -> bool { a.parse::<lettre::Address>().is_ok() }

impl Station {
    pub(crate) fn rules(&self, c: &Db) -> Result<Value, Fail> {
        let mut all = db::rows(c, "SELECT id, name, active, config FROM rules ORDER BY name, id", ())?;
        for r in &mut all { r["config"] = serde_json::from_str(t(r, "config")).unwrap_or_default() }
        Ok(json!(all))
    }
    /// { name, active, config: { events, classes, doors, schedule, pause, names, does: [{ kind, to, door, zone }] } }
    pub(crate) fn rule_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let (name, g) = (push::safe(t(b, "name")).chars().take(80).collect::<String>(), &b["config"]);
        if name.is_empty() { return fail(400, "name-missing") }
        let classes: Vec<&Value> = g["classes"].as_array().into_iter().flatten().filter(|x| ["granted", "denied", "alarm", "info"].iter().any(|k| *x == k)).collect();
        let events = list(&g["events"]);
        if events.is_empty() && classes.is_empty() { return fail(400, "rule-when") }
        let mut does = vec![];
        for d in g["does"].as_array().into_iter().flatten().take(20) {
            let (kind, to, n) = (t(d, "kind"), t(d, "to"), |k: &str| d[k].as_i64().unwrap_or(0));
            if !DOES.contains(&kind) { return fail(400, "rule-does") }
            if kind == "mail" && (to.is_empty() || !to.split([',', ';']).all(|a| mail_ok(a.trim()))) { return fail(400, "mail-address") }
            if kind == "hook" && !(to.starts_with("http://") || to.starts_with("https://")) { return fail(400, "bad-address") }
            if ["arm", "disarm", "fire"].contains(&kind) && n("zone") == 0 { return fail(400, "rule-zone") }
            does.push(json!({ "kind": kind, "to": to, "door": n("door"), "zone": n("zone") }));
        }
        if does.is_empty() { return fail(400, "rule-does") }
        let names: serde_json::Map<String, Value> = g["names"].as_object().into_iter().flatten().take(200).filter(|(k, v)| k.len() < 20 && v.as_str().is_some_and(|v| v.len() < 200)).map(|(k, v)| (k.clone(), v.clone())).collect();
        let config = json!({ "events": events, "classes": classes, "doors": list(&g["doors"]), "schedule": g["schedule"].as_i64().unwrap_or(0), "pause": g["pause"].as_i64().unwrap_or(10).clamp(0, 86_400), "names": names, "does": does });
        let r = self.work(|c| {
            // From now on, not for everything that ever happened.
            if db::number(c, "SELECT count(*) FROM rules WHERE active = 1", ())? == 0 { crate::set(c, "rulesLast", &db::number(c, "SELECT max(id) FROM events", ())?.to_string())? }
            let id = if id == 0 {
                let id = c.next("rules")?;
                c.execute("INSERT INTO rules (id, name, active, config) VALUES (?1, ?2, ?3, ?4)", params![id, &name, b["active"] != false, config.to_string()])?;
                id
            } else {
                if c.execute("UPDATE rules SET name = ?2, active = ?3, config = ?4 WHERE id = ?1", params![id, &name, b["active"] != false, config.to_string()])? == 0 { return fail(404, "missing") }
                id
            };
            self.note(c, who, "rule-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
    pub(crate) fn rule_delete(&self, c: &Db, id: i64, who: &str) -> Result<(), Fail> {
        let r = db::row(c, "SELECT name FROM rules WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        c.execute("DELETE FROM rules WHERE id = ?1", [id])?;
        self.note(c, who, "rule-deleted", t(&r, "name"))
    }

    /// Looks at what is new since the last time.
    pub(crate) fn rules_run(&self) {
        let version = *self.version.lock().unwrap_or_else(|e| e.into_inner());
        if self.ruled.swap(version, Ordering::SeqCst) == version { return }
        let r = self.work(|c| {
            let rules = db::rows(c, "SELECT id, name, config FROM rules WHERE active = 1 ORDER BY id", ())?;
            if rules.is_empty() { return Ok(false) }
            let last = db::setting(c, "rulesLast")?.parse::<i64>().unwrap_or(0);
            let events = db::rows(c, "SELECT id, at, sn, device, door, pin, name, event, class, note FROM events WHERE id > ?1 ORDER BY id LIMIT 50", [last])?;
            let Some(end) = events.last().and_then(|e| e["id"].as_i64()) else { return Ok(false) };
            for e in &events { for r in &rules { self.rule_on(c, r, e)? } }
            crate::set(c, "rulesLast", &end.to_string())?;
            Ok(true)
        });
        match r {
            // More may wait, and what was done may be an event itself.
            Ok(true) => { self.changed(); self.ruled.store(0, Ordering::SeqCst) }
            Ok(false) => {}
            Err(Fail(_, e)) => { eprintln!("rules: {e}"); self.ruled.store(0, Ordering::SeqCst) }
        }
    }
    fn rule_on(&self, c: &Db, r: &Value, e: &Value) -> Result<(), Fail> {
        let g: Value = serde_json::from_str(t(r, "config")).unwrap_or_default();
        let code = e["event"].as_i64().unwrap_or(-1);
        if !has(&g["events"], code) && !g["classes"].as_array().is_some_and(|a| a.contains(&e["class"])) { return Ok(()) }
        let door = match (t(e, "door"), t(e, "sn")) {
            ("", _) => 0,
            (d, "") => db::row(c, "SELECT id FROM doors WHERE name = ?1 ORDER BY id LIMIT 1", [d])?.and_then(|d| d["id"].as_i64()).unwrap_or(0),
            (d, sn) => db::row(c, "SELECT id FROM doors WHERE name = ?1 AND sn = ?2 ORDER BY id LIMIT 1", [d, sn])?.and_then(|d| d["id"].as_i64()).unwrap_or(0),
        };
        if g["doors"].as_array().is_some_and(|a| !a.is_empty()) && !has(&g["doors"], door) { return Ok(()) }
        let s = g["schedule"].as_i64().unwrap_or(0);
        if s != 0 && !db::row(c, "SELECT days FROM schedules WHERE id = ?1", [s])?.is_some_and(|s| open_now(t(&s, "days"))) { return Ok(()) }
        {
            let (key, n) = ((r["id"].as_i64().unwrap_or(0), door), now());
            let mut all = self.rested.lock().unwrap_or_else(|e| e.into_inner());
            if all.get(&key).is_some_and(|at| n - at < g["pause"].as_i64().unwrap_or(0) * 1000) { return Ok(()) }
            all.insert(key, n);
        }
        let old = (chrono::Local::now() - chrono::Duration::seconds(FRESH)).format("%Y-%m-%d %H:%M:%S").to_string();
        let (name, by) = (t(r, "name"), format!("↻ {}", t(r, "name")));
        let what = g["names"][code.to_string()].as_str().map_or_else(|| code.to_string(), String::from);
        for d in g["does"].as_array().into_iter().flatten() {
            let kind = t(d, "kind");
            let of = match d["door"].as_i64().unwrap_or(0) { 0 => door, n => n };
            let result = match kind {
                "mail" => {
                    let lines = [t(e, "at"), &what, t(e, "door"), if t(e, "name").is_empty() { t(e, "pin") } else { t(e, "name") }, t(e, "device"), t(e, "note")];
                    let text = lines.iter().filter(|l| !l.is_empty()).copied().collect::<Vec<_>>().join("\r\n");
                    self.post_out(c, "mail", t(d, "to"), &json!({ "subject": format!("[MyOfficeStation] {name}: {what}{}{}", if t(e, "door").is_empty() { "" } else { " · " }, t(e, "door")), "text": text }))
                }
                "hook" => self.post_out(c, "hook", t(d, "to"), &json!({ "rule": name, "id": e["id"], "at": e["at"], "event": code, "name": what, "class": e["class"], "door": e["door"], "device": e["device"], "pin": e["pin"], "person": e["name"], "note": e["note"] })),
                _ if t(e, "at") < old.as_str() => Ok(()),
                // What opens by order is not a reason to open: that would go round and round.
                "open" if of == 0 || [8, 9, 200].contains(&code) => Ok(()),
                "open" => self.door_command(c, of, true, &by),
                "lock" | "unlock" => self.lock_doors(c, &d["door"].as_i64().filter(|n| *n > 0).into_iter().collect::<Vec<_>>(), kind == "lock", &by),
                _ => match zones(c, if kind == "fire" { "fire" } else { "guard" })?.into_iter().find(|z| z["id"] == d["zone"]) {
                    None => fail(404, "missing"),
                    Some(z) if kind == "fire" => self.fire(c, &z, true, false, &by).map(|_| ()),
                    Some(z) => self.guard(c, &z, kind == "arm", &by),
                },
            };
            if let Err(Fail(_, why)) = result { self.note(c, "-", "rule-failed", &format!("{name}: {why}"))? }
        }
        Ok(())
    }

    // ───────────── what goes out

    fn post_out(&self, c: &Db, kind: &str, to: &str, body: &Value) -> Result<(), Fail> {
        c.execute("INSERT INTO outbox (id, kind, target, body, state, tries, due, at, problem) VALUES (?1, ?2, ?3, ?4, 'waiting', 0, 0, ?5, '')", params![c.next("outbox")?, kind, to, body.to_string(), local_time()])?;
        Ok(())
    }
    pub(crate) fn outbox(&self, c: &Db) -> Result<Value, Fail> { Ok(json!(db::rows(c, "SELECT id, kind, target, state, tries, at, problem FROM outbox ORDER BY id DESC LIMIT 100", ())?)) }
    pub(crate) fn outbox_send(&self) {
        let Ok(all) = self.work(|c| Ok(db::rows(c, "SELECT id, kind, target, body, tries FROM outbox WHERE state = 'waiting' AND due <= ?1 ORDER BY id LIMIT 10", [now()])?)) else { return };
        for o in &all {
            let b: Value = serde_json::from_str(t(o, "body")).unwrap_or_default();
            let r = if t(o, "kind") == "mail" { self.send_mail(t(o, "target"), t(&b, "subject"), t(&b, "text"), vec![]).map_err(|e| e.1) } else {
                net::client::ask("POST", t(o, "target"), &[("Content-Type", "application/json")], b.to_string().as_bytes(), Duration::from_secs(10), false).and_then(|r| if (200..300).contains(&r.status) { Ok(()) } else { Err(format!("HTTP {}", r.status)) })
            };
            let n = o["tries"].as_i64().unwrap_or(0) + 1;
            let (state, why) = match r { Ok(()) => ("sent", String::new()), Err(e) => (if n >= MOST_TRIES { "failed" } else { "waiting" }, e.chars().take(300).collect()) };
            // 10 s, 40 s, 90 s …
            let _ = self.work(|c| Ok(c.execute("UPDATE outbox SET state = ?2, tries = ?3, due = ?4, problem = ?5 WHERE id = ?1", params![o["id"].as_i64(), state, n, now() + n * n * 10_000, &why])?));
        }
        if !all.is_empty() { self.changed() }
    }

    // ───────────── the mail server

    pub(crate) fn mail_settings(&self, c: &Db) -> Result<Value, Fail> {
        let mut v: Value = serde_json::from_str(&db::setting(c, "mail")?).unwrap_or(json!({ "host": "", "port": 587, "how": "starttls", "user": "", "from": "" }));
        v["hasPassword"] = json!(!db::setting(c, "mailPassword")?.is_empty());
        Ok(v)
    }
    pub(crate) fn mail_save(&self, c: &Db, b: &Value, who: &str) -> Result<(), Fail> {
        let how = ["starttls", "tls", "none"].into_iter().find(|h| t(b, "how") == *h).unwrap_or("starttls");
        if !t(b, "host").is_empty() && !mail_ok(t(b, "from")) { return fail(400, "mail-address") }
        // A password belongs to its server.
        if self.mail_settings(c)?["host"] != t(b, "host") { crate::set(c, "mailPassword", "")? }
        if !t(b, "password").is_empty() { self.seal(c, "mailPassword", t(b, "password"))? }
        crate::set(c, "mail", &json!({ "host": t(b, "host"), "port": b["port"].as_i64().unwrap_or(587).clamp(1, 65535), "how": how, "user": t(b, "user"), "from": t(b, "from") }).to_string())?;
        self.note(c, who, "mail-changed", t(b, "host"))
    }
    /// `to`: one address or several, with commas between.
    pub(crate) fn send_mail(&self, to: &str, subject: &str, text: &str, files: Vec<(String, &str, Vec<u8>)>) -> Result<(), Fail> {
        use lettre::message::{header::ContentType, Attachment, MultiPart, SinglePart};
        use lettre::transport::smtp::client::{Tls, TlsParameters};
        use lettre::Transport;
        let (v, password) = self.work(|c| Ok((self.mail_settings(c)?, self.sealed(c, "mailPassword")?)))?;
        let host = t(&v, "host");
        if host.is_empty() { return fail(409, "no-mail-server") }
        let bad = |e: &dyn std::fmt::Display| Fail(502, e.to_string());
        let mut m = lettre::Message::builder().from(t(&v, "from").parse().map_err(|_| Fail(400, "mail-address".into()))?).subject(push::safe(subject));
        for a in to.split([',', ';']).map(str::trim).filter(|a| !a.is_empty()) { m = m.to(a.parse().map_err(|_| Fail(400, "mail-address".into()))?) }
        let mut parts = MultiPart::mixed().singlepart(SinglePart::plain(text.to_string()));
        for (name, kind, b) in files { parts = parts.singlepart(Attachment::new(name).body(b, ContentType::parse(kind).map_err(|e| bad(&e))?)) }
        let m = m.multipart(parts).map_err(|e| Fail(400, e.to_string()))?;
        let tls = || TlsParameters::new(host.to_string()).map_err(|e| bad(&e));
        let mut s = lettre::SmtpTransport::builder_dangerous(host).port(v["port"].as_u64().unwrap_or(587) as u16).timeout(Some(Duration::from_secs(20)))
            .tls(match t(&v, "how") { "tls" => Tls::Wrapper(tls()?), "none" => Tls::None, _ => Tls::Required(tls()?) });
        if !t(&v, "user").is_empty() { s = s.credentials(lettre::transport::smtp::authentication::Credentials::new(t(&v, "user").into(), password)) }
        s.build().send(&m).map(|_| ()).map_err(|e| bad(&e))
    }
}
