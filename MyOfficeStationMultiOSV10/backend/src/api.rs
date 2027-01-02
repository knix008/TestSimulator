//! The API of the front ends. See doc/API.md. Roles: viewer reads, operator works with people and
//! doors, admin also with terminals, cameras, settings and operators.
use crate::db::{self, Db};
use crate::{fail, local_time, now, params, push, secret, Fail, Station};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

type Q = HashMap<String, String>;
const SESSION: i64 = 12 * 3_600_000;

/// The databases chosen on the settings page: encrypted, as the addresses hold passwords.
pub fn saved_databases(folder: &Path, vault: &secret::Vault) -> Result<Vec<String>, String> {
    match std::fs::read(folder.join("station.dat")) {
        Ok(b) => vault.unlock(&b).and_then(|b| serde_json::from_slice(&b).ok()).ok_or("station.dat does not fit station.key".into()),
        Err(_) => Ok(vec!["sqlite:station.db".into()]),
    }
}

pub(crate) fn t<'a>(b: &'a Value, k: &str) -> &'a str { b[k].as_str().unwrap_or("").trim() }
pub(crate) fn name_of(b: &Value) -> Result<String, Fail> {
    let n: String = push::safe(t(b, "name")).chars().take(80).collect();
    if n.is_empty() { fail(400, "name-missing") } else { Ok(n) }
}
pub(crate) fn day_ok(d: &str) -> bool { d.is_empty() || (d.len() == 10 && chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()) }
pub(crate) fn ids(v: &Value) -> Vec<i64> { v.as_array().into_iter().flatten().filter_map(Value::as_i64).collect() }

/// What a "custom" account can be given: 0 nothing, 1 to look, 2 to change. Settings, accounts and
/// automatic rules are for administrators alone, as they lead to everything else.
pub const AREAS: [&str; 11] = ["doors", "people", "visitors", "access", "zones", "plans", "devices", "cameras", "recordings", "events", "attendance"];
fn area(first: &str) -> &str {
    match first { "blocked" | "departments" | "faces" => "people", "logs" => "devices", "groups" | "schedules" => "access", "muster" => "zones", "lockdown" | "tap" => "doors", "shifts" | "holidays" | "leaves" | "stamps" => "attendance", other => other }
}
fn custom_may(rights: &Value, method: &str, p: &[&str]) -> bool {
    let has = |a: &str| if AREAS.contains(&a) { rights[a].as_i64().unwrap_or(0) } else { 0 };
    match (method, p[0]) {
        (_, "me") | ("POST", "logout") | ("GET", "live") => true,
        ("POST", "assistant") => AREAS.iter().all(|a| has(a) > 0),
        // Names that other views need: nobody's data.
        ("GET", "doors" | "groups" | "schedules" | "cameras" | "shifts" | "settings" | "zones" | "devices" | "departments") if p.len() == 1 => true,
        ("POST", "people") if p.last() == Some(&"send") => has("people") > 1 && has("devices") > 0,
        (_, "logs") => has("devices") > 1 && has("events") > 0,
        (_, "search") => has("devices") > 1 || has("cameras") > 1,
        ("GET", "people" | "visitors") if p.len() > 1 => has(p[0]) > 1,
        ("GET", x) => has(area(x)) > 0,
        (_, x) => has(area(x)) > 1,
    }
}
/// Role and rights as an account is saved with; the rights only where the role is "custom".
fn role_of(b: &Value) -> Result<(&str, Option<String>), Fail> {
    match t(b, "role") {
        r @ ("admin" | "operator" | "viewer") => Ok((r, None)),
        "custom" => Ok(("custom", Some(json!(AREAS.iter().map(|a| (a.to_string(), json!(b["rights"][a].as_i64().unwrap_or(0).clamp(0, 2)))).collect::<serde_json::Map<_, _>>()).to_string()))),
        _ => fail(400, "role"),
    }
}

/// WHERE for events, from filters that both the page and the assistant use. LIKE treats % and _ of
/// the user as marks of its own: harmless here.
pub fn event_filter(q: &Q) -> (String, Vec<db::Val>) {
    let (mut w, mut p): (Vec<String>, Vec<db::Val>) = (vec!["1 = 1".into()], vec![]);
    let mut add = |sql: &str, v: db::Val| { p.push(v); w.push(sql.replace('#', &format!("?{}", p.len()))) };
    let g = |k: &str| q.get(k).map(|v| v.trim()).filter(|v| !v.is_empty());
    if let Some(v) = g("from") { add("e.at >= #", v.into()) }
    if let Some(v) = g("to") { add("e.at <= #", if v.len() == 10 { format!("{v} 23:59:59").into() } else { v.into() }) }
    if let Some(v) = g("hourFrom") { add("substring(e.at, 12, 5) >= #", v.into()) }
    if let Some(v) = g("hourTo") { add("substring(e.at, 12, 5) <= #", v.into()) }
    if let Some(v) = g("class") { add("e.class = #", v.into()) }
    if let Some(v) = g("door") { add("e.door LIKE #", format!("%{v}%").into()) }
    if let Some(v) = g("person") { add("e.name LIKE #", format!("%{v}%").into()) }
    if let Some(v) = g("department") { add("e.pin IN (SELECT pin FROM people WHERE department LIKE #)", format!("%{v}%").into()) }
    if let Some(v) = g("text") { add("(e.name LIKE # OR e.pin LIKE # OR e.door LIKE # OR e.device LIKE # OR e.note LIKE #)", format!("%{v}%").into()) }
    if g("picture").is_some() { w.push("e.picture IS NOT NULL".into()) }
    (w.join(" AND "), p)
}
const EVENT: &str = "e.id, e.at, e.sn, e.device, e.door, e.pin, e.name, e.event, e.class, e.method, e.direction, CASE WHEN e.picture IS NULL THEN 0 ELSE 1 END AS picture, e.note";
pub fn events(c: &Db, q: &Q, most: usize) -> Result<Vec<Value>, Fail> {
    let (w, p) = event_filter(q);
    Ok(db::rows(c, &format!("SELECT {EVENT} FROM events e WHERE {w} ORDER BY e.at DESC, e.id DESC LIMIT {most}"), p)?)
}

impl Station {
    pub fn api(&self, method: &str, path: &str, q: &Q, b: &Value, token: &str) -> Result<Value, Fail> {
        let p: Vec<&str> = path.split('/').collect();
        match (method, p.as_slice()) {
            ("GET", ["state"]) => return self.work(|c| Ok(json!({ "setup": false, "defaultLogin": db::row(c, "SELECT id FROM operators WHERE name = 'admin'", ())?.is_some_and(|o| db::setting(c, "defaultLogin").is_ok_and(|d| o["id"].as_i64().is_some_and(|i| i.to_string() == d))), "version": env!("CARGO_PKG_VERSION") }))),
            ("POST", ["login"]) => return self.login(b),
            _ => {}
        }
        let me = self.work(|c| {
            let me = db::row(c, "SELECT o.id, o.name, o.role, o.rights FROM sessions s JOIN operators o ON o.id = s.operator WHERE s.token = ?1 AND s.expires > ?2", params![secret::sha256(token), now()])?;
            me.ok_or(Fail(401, "sign-in".into()))
        })?;
        let mut me = me;
        me["rights"] = serde_json::from_str(t(&me, "rights")).unwrap_or_default();
        let who = t(&me, "name").to_string();
        let level = |r: &str| match r { "admin" => 3, "operator" => 2, _ => 1 };
        let least = match (method, p[0]) {
            ("POST", "logout" | "assistant") | ("GET", _) => match p[0] { "operators" | "audit" | "database" | "genetec" | "certificate" | "rules" | "outbox" | "mail" | "directory" | "search" | "logs" | "logfiles" => 3, "recordings" | "blocked" => 2, "people" | "visitors" if p.len() > 1 => 2, _ => 1 },
            (_, "people" | "departments" | "faces" | "groups" | "schedules" | "visitors" | "leaves" | "stamps" | "muster" | "blocked" | "lockdown") => 2,
            // Running a zone is an operator's work, laying one out is not.
            ("POST", "zones") if p.len() == 3 => 2,
            ("POST", "devices") if p.last() == Some(&"happen") => 2,
            ("POST", "doors") | ("POST", "tap") => 2,
            ("PUT", "me") => 1,
            _ => 3,
        };
        let custom = t(&me, "role") == "custom";
        if if custom { !custom_may(&me["rights"], method, &p) } else { level(t(&me, "role")) < least } { return fail(403, "not-allowed") }
        let id = |i: usize| p.get(i).and_then(|x| x.parse::<i64>().ok()).ok_or(Fail(404, "missing".into()));
        // Of the administrators one is the master: only that one makes, changes and deletes administrators.
        let master = me["role"] == "admin" && self.work(|c| Ok(db::setting(c, "master")?))? == me["id"].to_string();
        let mine = |c: &Db, role: &str, id: i64| -> Result<(), Fail> {
            let was = db::row(c, "SELECT role FROM operators WHERE id = ?1", [id])?;
            if !master && id != me["id"].as_i64().unwrap_or(0) && (role == "admin" || was.is_some_and(|o| o["role"] == "admin")) { fail(403, "master-only") } else { Ok(()) }
        };
        let done = |r: Result<(), Fail>| { r?; self.changed(); Ok(Value::Null) };
        // Sending people to a terminal lets them in there: that takes the right to change access.
        if p[0] == "devices" && !t(b, "people").is_empty() && custom && me["rights"]["access"].as_i64().unwrap_or(0) < 2 { return fail(403, "not-allowed") }
        match (method, p.as_slice()) {
            ("GET", ["me"]) => { let d = self.default_password(me["id"].as_i64())?; me["defaultPassword"] = json!(d); me["master"] = json!(master); Ok(me) }
            ("PUT", ["me"]) => self.own_account(&me, b, token),
            ("POST", ["logout"]) => done(self.work(|c| { c.execute("DELETE FROM sessions WHERE token = ?1", [secret::sha256(token)])?; self.note(c, &who, "signed-out", "") })),
            ("GET", ["live"]) => {
                let n = |k: &str| q.get(k).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
                let version = self.newer(n("since") as u64, Duration::from_secs(if n("since") > 0 { 20 } else { 0 }));
                let mut v = self.live(version, n("after"))?;
                if custom && me["rights"]["events"].as_i64().unwrap_or(0) == 0 { v["events"] = json!([]) }
                Ok(v)
            }

            ("GET", ["people"]) => self.work(|c| Ok(json!(self.people(c)?))),
            // Everything about many people at once; before the ways with a number.
            ("POST", ["people", "bulk"]) => self.people_bulk(b, &who),
            ("POST", ["people", "export"]) => self.people_export(b, &who),
            ("POST", ["people", "send"]) => self.people_send(b, &who),
            ("POST", ["people", "move"]) => self.people_move(b, &who),
            ("POST", ["faces", "check"]) => self.face_check(b),
            ("GET", ["departments"]) => self.work(|c| self.departments(c)),
            ("POST", ["departments"]) => self.department_save(0, b, &who),
            ("PUT", ["departments", _]) => self.department_save(id(1)?, b, &who),
            ("DELETE", ["departments", _]) => { let id = id(1)?; done(self.work(|c| self.department_delete(c, id, &who))) }
            ("GET", ["people", _, "photo"]) => { let id = id(1)?; self.work(|c| Ok(json!(self.photo(c, id)?.map(|x| x.1)))) }
            ("POST", ["people"]) => self.person_save(0, b, &who),
            ("PUT", ["people", _]) => self.person_save(id(1)?, b, &who),
            ("DELETE", ["people", _]) => {
                let id = id(1)?;
                done(self.work(|c| {
                    let u = db::row(c, "SELECT pin FROM people WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
                    self.remove_everywhere(c, t(&u, "pin"))?;
                    for sql in ["DELETE FROM person_groups WHERE person = ?1", "DELETE FROM people WHERE id = ?1"] { c.execute(sql, [id])?; }
                    self.forget_person(c, t(&u, "pin"))?;
                    self.note(c, &who, "person-deleted", t(&u, "pin"))
                }))
            }

            ("POST", [kind @ ("people" | "visitors"), _, "pass"]) => self.pass(kind, id(1)?, b, &who),
            ("GET", ["blocked"]) => self.work(|c| Ok(json!(db::rows(c, "SELECT card, reason, name, at, operator FROM blocked ORDER BY at DESC, card", ())?))),
            ("POST", ["blocked"]) => done(self.work(|c| self.block(c, b, &who))),
            ("DELETE", ["blocked", card]) => done(self.work(|c| {
                if c.execute("DELETE FROM blocked WHERE card = ?1", [*card])? == 0 { return fail(404, "missing") }
                self.note(c, &who, "card-freed", card)
            })),

            ("GET", ["schedules"]) => self.work(|c| {
                let mut all = db::rows(c, "SELECT id, name, days FROM schedules ORDER BY id", ())?;
                for s in &mut all { s["days"] = serde_json::from_str(t(s, "days")).unwrap_or_default() }
                Ok(json!(all))
            }),
            ("POST", ["schedules"]) => self.schedule_save(0, b, &who),
            ("PUT", ["schedules", _]) => self.schedule_save(id(1)?, b, &who),
            ("DELETE", ["schedules", _]) => {
                let id = id(1)?;
                if id == 1 { return fail(409, "in-use") }
                done(self.work(|c| {
                    if db::number(c, "SELECT count(*) FROM group_doors WHERE schedule = ?1", [id])? + db::number(c, "SELECT count(*) FROM group_floors WHERE schedule = ?1", [id])? > 0 || self.schedule_used(c, id)? { return fail(409, "in-use") }
                    c.execute("DELETE FROM schedules WHERE id = ?1", [id])?;
                    self.note(c, &who, "schedule-deleted", &id.to_string())
                }))
            }
            ("GET", ["groups"]) => self.work(|c| {
                let mut all = db::rows(c, "SELECT g.id, g.name, (SELECT count(*) FROM person_groups p WHERE p.grp = g.id) AS people FROM access_groups g ORDER BY g.name", ())?;
                let doors = db::rows(c, "SELECT grp, door, schedule FROM group_doors", ())?;
                let floors = db::rows(c, "SELECT grp, lift, floor, schedule FROM group_floors ORDER BY lift, floor", ())?;
                for g in &mut all { let id = g["id"].clone(); g["doors"] = doors.iter().filter(|d| d["grp"] == id).cloned().collect(); g["floors"] = floors.iter().filter(|d| d["grp"] == id).cloned().collect() }
                Ok(json!(all))
            }),
            ("POST", ["groups"]) => self.group_save(0, b, &who),
            ("PUT", ["groups", _]) => self.group_save(id(1)?, b, &who),
            ("DELETE", ["groups", _]) => {
                let id = id(1)?;
                done(self.work(|c| {
                    let people = db::rows(c, "SELECT person FROM person_groups WHERE grp = ?1", [id])?;
                    for sql in ["DELETE FROM person_groups WHERE grp = ?1", "DELETE FROM group_doors WHERE grp = ?1", "DELETE FROM group_floors WHERE grp = ?1", "DELETE FROM access_groups WHERE id = ?1"] { c.execute(sql, [id])?; }
                    for p in people { self.sync_user(c, p["person"].as_i64().unwrap_or(0))? }
                    self.note(c, &who, "group-deleted", &id.to_string())
                }))
            }

            ("GET", ["doors"]) => self.work(|c| Ok(json!(self.doors(c)?))),
            ("PUT", ["doors", _]) => {
                let (id, name) = (id(1)?, name_of(b)?);
                done(self.work(|c| {
                    if b["rule"].is_object() { let r = self.door_rule(c, &b["rule"])?; c.execute("UPDATE doors SET terms = ?2 WHERE id = ?1", params![id, r])?; self.stand(c, id)?; self.tell_to_ask(c)? }
                    c.execute("UPDATE doors SET name = ?2, seconds = ?3, camera = ?4 WHERE id = ?1", params![id, name.clone(), b["seconds"].as_i64().unwrap_or(5).clamp(1, 254), b["camera"].as_i64().unwrap_or(0)])?;
                    self.note(c, &who, "door-changed", &name)
                }))
            }
            ("POST", ["doors", _, what @ ("open" | "quiet")]) => { let id = id(1)?; done(self.work(|c| self.door_command(c, id, *what == "open", &who))) }
            // Kept open by hand, now or for a time that is set. Without doors: all of them.
            ("POST", ["doors", "hold"]) => { let r = self.work(|c| self.hold_doors(c, b, &who))?; self.changed(); Ok(r) }
            // Without doors: all of them.
            ("POST", ["lockdown"]) => done(self.work(|c| self.lock_doors(c, &ids(&b["doors"]), b["on"] == true, &who))),

            ("GET", ["devices"]) => self.work(|c| Ok(json!(self.devices(c)?))),
            ("POST", ["devices", "virtual"]) => {
                let doors = b["doors"].as_i64().unwrap_or(1).clamp(1, 8);
                let sn = format!("VIRTUAL-{}", secret::token()[..8].to_uppercase());
                self.add_virtual(&sn, &name_of(b).unwrap_or_else(|_| sn.clone()), doors, b["osdp"] == true, &who)?;
                Ok(json!({ "sn": sn }))
            }
            ("PUT", ["devices", sn]) => { let name = name_of(b)?; done(self.work(|c| { c.execute("UPDATE devices SET name = ?2 WHERE sn = ?1", params![*sn, name.clone()])?; self.note(c, &who, "device-renamed", &format!("{sn} {name}")) })) }
            ("POST", ["devices", sn, "approve"]) => done(self.work(|c| {
                if c.execute("UPDATE devices SET approved = 1, ip = CASE WHEN new_ip <> '' THEN new_ip ELSE ip END, new_ip = '' WHERE sn = ?1", [*sn])? == 0 { return fail(404, "missing") }
                self.make_doors(c, sn)?;
                self.give_people(c, sn, b, &who)?;
                self.sync_device(c, sn)?;
                self.note(c, &who, "device-approved", sn)
            })),
            // Who is registered here goes to a terminal that did not have them.
            ("POST", ["devices", sn, "people"]) => {
                let n = self.work(|c| { self.give_people(c, sn, b, &who)?; self.sync_device(c, sn)?; Ok(db::number(c, "SELECT count(*) FROM device_people WHERE sn = ?1", [*sn])?) })?;
                self.changed();
                Ok(json!({ "people": n }))
            }
            ("POST", ["devices", sn, "sync"]) => done(self.work(|c| { self.sync_device(c, sn)?; self.note(c, &who, "device-synced", sn) })),
            // Everybody whose face is registered there comes here: only our own terminals can.
            ("POST", ["devices", sn, "collect"]) => done(self.work(|c| {
                let d = db::row(c, "SELECT fast FROM devices WHERE sn = ?1 AND approved = 1", [*sn])?.ok_or(Fail(404, "missing".into()))?;
                if d["fast"] != 1 { return fail(409, "not-ours") }
                self.queue(c, sn, "collect", "MOF SEND")?;
                self.note(c, &who, "device-collected", sn)
            })),
            ("POST", ["devices", sn, "reboot"]) => done(self.work(|c| {
                let d = db::row(c, "SELECT kind FROM devices WHERE sn = ?1 AND approved = 1", [*sn])?.ok_or(Fail(404, "missing".into()))?;
                self.queue(c, sn, "door", &push::reboot(t(&d, "kind")))?;
                self.note(c, &who, "device-rebooted", sn)
            })),
            ("GET", ["devices", sn, "commands"]) => self.work(|c| Ok(json!(db::rows(c, "SELECT id, topic, body, state, tries, ret, created FROM commands WHERE sn = ?1 ORDER BY id DESC LIMIT 100", [*sn])?))),
            ("DELETE", ["devices", sn]) => {
                if let Some(v) = self.virtuals.lock().unwrap_or_else(|e| e.into_inner()).remove(*sn) { v.end() }
                done(self.work(|c| {
                    c.execute("DELETE FROM group_doors WHERE door IN (SELECT id FROM doors WHERE sn = ?1)", [*sn])?;
                    for table in ["doors", "commands", "device_people", "device_logs", "devices"] { c.execute(&format!("DELETE FROM {table} WHERE sn = ?1"), [*sn])?; }
                    self.note(c, &who, "device-deleted", sn)
                }))
            }
            ("POST", ["tap"]) => Ok(json!({ "event": self.tap(b)? })),
            ("POST", ["devices", sn, "happen"]) => {
                let v = self.virtual_one(sn)?;
                if v.device.happen(t(b, "what"), b["door"].as_u64().unwrap_or(1) as u32, t(b, "pin")) { Ok(Value::Null) } else { fail(400, "missing") }
            }
            ("GET", ["devices", sn, "readers"]) => Ok(self.virtual_one(sn)?.readers()),

            ("GET", ["zones"]) => self.work(|c| {
                let mut all = self.zone_list(c)?;
                if custom && me["rights"]["zones"].as_i64().unwrap_or(0) == 0 { for z in &mut all { if z["people"].is_array() { z["people"] = json!([]) } } }
                Ok(json!(all))
            }),
            ("POST", ["zones"]) => self.zone_save(0, b, &who),
            ("PUT", ["zones", _]) => self.zone_save(id(1)?, b, &who),
            ("DELETE", ["zones", _]) => { let id = id(1)?; done(self.work(|c| self.zone_delete(c, id, &who))) }
            ("POST", ["zones", _, "alarm"]) => {
                let id = id(1)?;
                let away = self.work(|c| {
                    let z = crate::zones::zones(c, "fire")?.into_iter().find(|z| z["id"] == id).ok_or(Fail(404, "missing".into()))?;
                    self.fire(c, &z, b["on"] == true, b["drill"] == true, &who)
                })?;
                self.changed();
                Ok(json!({ "away": away }))
            }
            ("POST", ["zones", _, "guard"]) => {
                let id = id(1)?;
                done(self.work(|c| { let z = crate::zones::zones(c, "guard")?.into_iter().find(|z| z["id"] == id).ok_or(Fail(404, "missing".into()))?; self.guard(c, &z, b["on"] == true, &who) }))
            }
            ("POST", ["zones", _, "forgive"]) => { let id = id(1)?; done(self.work(|c| self.forgive(c, id, t(b, "pin"), &who))) }
            ("PUT", ["muster", _]) => { let id = id(1)?; done(self.work(|c| self.mark_safe(c, id, b["safe"] == true, &who))) }

            ("GET", ["plans"]) => self.work(|c| self.plans(c)),
            ("GET", ["plans", _, "picture"]) => { let id = id(1)?; self.work(|c| self.plan_picture(c, id)) }
            ("POST", ["plans"]) => self.plan_save(0, b, &who),
            ("PUT", ["plans", _]) => self.plan_save(id(1)?, b, &who),
            ("DELETE", ["plans", _]) => { let id = id(1)?; done(self.work(|c| self.plan_delete(c, id, &who))) }

            ("GET", ["rules"]) => self.work(|c| self.rules(c)),
            ("POST", ["rules"]) => self.rule_save(0, b, &who),
            ("PUT", ["rules", _]) => self.rule_save(id(1)?, b, &who),
            ("DELETE", ["rules", _]) => { let id = id(1)?; done(self.work(|c| self.rule_delete(c, id, &who))) }
            ("GET", ["outbox"]) => self.work(|c| self.outbox(c)),
            ("GET", ["mail"]) => self.work(|c| self.mail_settings(c)),
            ("PUT", ["mail"]) => done(self.work(|c| self.mail_save(c, b, &who))),
            ("POST", ["mail", "test"]) => self.send_mail(t(b, "to"), "MyOfficeStation", "OK", vec![]).map(|()| Value::Null),

            ("GET", ["directory"]) => self.work(|c| self.directory_settings(c)),
            ("PUT", ["directory"]) => done(self.work(|c| self.directory_save(c, b, &who))),
            ("POST", ["directory", "test"]) => self.directory_test(),
            ("POST", ["directory", "sync"]) => self.directory_sync(&who),

            ("GET", ["visitors"]) => self.work(|c| Ok(json!(self.visitors(c)?))),
            ("GET", ["visitors", _, "phone"]) => { let id = id(1)?; self.work(|c| Ok(json!(self.visitor_phone(c, id)?))) }
            ("POST", ["visitors"]) => self.visitor_save(0, b, &who),
            ("PUT", ["visitors", _]) => self.visitor_save(id(1)?, b, &who),
            ("POST", ["visitors", _, what @ ("arrive" | "leave" | "cancel")]) => { let id = id(1)?; done(self.work(|c| self.visitor_move(c, id, what, &who))) }
            ("DELETE", ["visitors", _]) => { let id = id(1)?; done(self.work(|c| self.visitor_delete(c, id, &who))) }

            ("GET", ["events"]) => self.work(|c| {
                let (w, p) = event_filter(q);
                Ok(json!({ "total": db::number(c, &format!("SELECT count(*) FROM events e WHERE {w}"), p)?, "rows": events(c, q, 500)? }))
            }),
            ("GET", ["events", _, "picture"]) => {
                let id = id(1)?;
                let b = self.work(|c| Ok(db::blob(c, "SELECT picture FROM events WHERE id = ?1", [id])?))?;
                Ok(json!(b.and_then(|b| self.vault.unlock(&b)).map(|b| STANDARD.encode(b))))
            }

            ("GET", ["attendance", "report"]) => self.work(|c| self.attendance(c, q)),
            ("GET", ["shifts"]) => self.work(|c| self.shifts(c)),
            ("POST", ["shifts"]) => self.shift_save(0, b, &who),
            ("PUT", ["shifts", _]) => self.shift_save(id(1)?, b, &who),
            ("DELETE", ["shifts", _]) => { let id = id(1)?; done(self.work(|c| self.shift_delete(c, id, &who))) }
            ("PUT", ["holidays"]) => done(self.work(|c| self.holidays_save(c, b, &who))),
            ("POST", ["leaves"]) => done(self.work(|c| self.leave_save(c, b, &who))),
            ("DELETE", ["leaves", _]) => { let id = id(1)?; done(self.work(|c| { c.execute("DELETE FROM leaves WHERE id = ?1", [id])?; self.note(c, &who, "leave-deleted", &id.to_string()) })) }
            ("POST", ["stamps"]) => done(self.work(|c| self.stamp_save(c, b, &who))),
            // First and last time a person was let in, for each day.
            ("GET", ["attendance"]) => self.work(|c| {
                let mut q = q.clone();
                q.insert("class".into(), "granted".into());
                let (w, p) = event_filter(&q);
                Ok(json!(db::rows(c, &format!("SELECT substring(e.at, 1, 10) AS d, e.pin, max(e.name) AS name, min(e.at) AS first_at, max(e.at) AS last_at, count(*) AS n FROM events e WHERE {w} AND e.pin <> '' GROUP BY substring(e.at, 1, 10), e.pin ORDER BY substring(e.at, 1, 10) DESC, e.pin LIMIT 2000"), p)?))
            }),

            ("GET", ["cameras"]) => self.work(|c| Ok(json!(db::rows(c, "SELECT id, name, address, login, stream, model, record FROM cameras ORDER BY name", ())?))),
            ("GET", ["cameras", "discover"]) => Ok(net::onvif::discover(Duration::from_millis(2200)).into_iter().map(|(a, n)| json!({ "address": a, "name": n })).collect()),
            ("GET", ["search"]) => self.search_state(),
            ("POST", ["search"]) => self.search_begin(t(b, "range"), &who),
            ("GET", ["cameras", _, "frame"]) => Ok(json!(STANDARD.encode(self.frame(id(1)?)?))),
            ("POST", ["cameras"]) => { let r = self.camera_save(0, b)?; self.work(|c| self.note(c, &who, "camera-saved", t(b, "name")))?; self.changed(); Ok(r) }
            ("PUT", ["cameras", _]) => { let r = self.camera_save(id(1)?, b)?; self.work(|c| self.note(c, &who, "camera-saved", t(b, "name")))?; self.changed(); Ok(r) }
            ("PUT", ["cameras", _, "record"]) => {
                let (id, how) = (id(1)?, ["event", "always"].into_iter().find(|x| t(b, "record") == *x));
                done(self.work(|c| {
                    if c.execute("UPDATE cameras SET record = ?2 WHERE id = ?1", params![id, how])? == 0 { return fail(404, "missing") }
                    self.note(c, &who, "camera-recording", how.unwrap_or("-"))
                }))
            }
            ("GET", ["recordings"]) => self.work(|c| self.recordings(c, q)),
            ("GET", ["recordings", _, "frames"]) => { let n = |k: &str, d: i64| q.get(k).and_then(|v| v.parse().ok()).unwrap_or(d); self.recording_frames(id(1)?, n("from", 0), n("most", 20) as usize) }
            ("GET", ["recordings", _, "avi"]) => {
                let (id, from) = (id(1)?, q.get("from").and_then(|v| v.parse().ok()).unwrap_or(0));
                if from == 0 { self.work(|c| self.note(c, &who, "recording-exported", &id.to_string()))? }
                self.recording_avi(id, from)
            }
            ("DELETE", ["recordings", _]) => { let r = self.recording_delete(id(1)?, &who); done(r) }
            ("DELETE", ["cameras", _]) => { let id = id(1)?; done(self.work(|c| { c.execute("UPDATE doors SET camera = 0 WHERE camera = ?1", [id])?; let n = db::row(c, "SELECT name FROM cameras WHERE id = ?1", [id])?.unwrap_or_default(); c.execute("DELETE FROM cameras WHERE id = ?1", [id])?; self.note(c, &who, "camera-deleted", t(&n, "name")) })) }

            ("GET", ["operators"]) => self.work(|c| { let mut all = db::rows(c, "SELECT id, name, role, rights FROM operators ORDER BY name", ())?; let m = db::setting(c, "master")?; for o in &mut all { o["master"] = json!(o["id"].to_string() == m); o["rights"] = serde_json::from_str(t(o, "rights")).unwrap_or_default() } Ok(json!(all)) }),
            ("POST", ["operators"]) => {
                let (name, pw, (role, rights)) = (name_of(b)?.to_lowercase(), t(b, "password"), role_of(b)?);
                if pw.chars().count() < 8 { return fail(400, "password-short") }
                let hash = secret::hash_password(pw);
                done(self.work(|c| {
                    mine(c, role, 0)?;
                    if db::number(c, "SELECT count(*) FROM operators WHERE name = ?1", [&name])? > 0 { return fail(409, "name-taken") }
                    c.execute("INSERT INTO operators (id, name, hash, role, rights) VALUES (?1, ?2, ?3, ?4, ?5)", params![c.next("operators")?, &name, &hash, role, rights.clone()])?;
                    self.note(c, &who, "operator-added", &format!("{name} ({role})"))
                }))
            }
            ("PUT", ["operators", _]) => {
                let (id, name, pw, (role, rights)) = (id(1)?, name_of(b)?.to_lowercase(), t(b, "password"), role_of(b)?);
                if !pw.is_empty() && pw.chars().count() < 8 { return fail(400, "password-short") }
                // Nobody takes their own rights away: so one administrator always remains.
                if me["id"] == id && role != "admin" { return fail(409, "own-role") }
                let hash = (!pw.is_empty()).then(|| secret::hash_password(pw));
                done(self.work(|c| {
                    if db::number(c, "SELECT count(*) FROM operators WHERE id = ?1", [id])? == 0 { return fail(404, "missing") }
                    mine(c, role, id)?;
                    self.rename(c, id, &name)?;
                    c.execute("UPDATE operators SET role = ?2, rights = ?3 WHERE id = ?1", params![id, role, rights.clone()])?;
                    if let Some(h) = &hash { self.new_password(c, id, h, "")? }
                    self.note(c, &who, "operator-changed", &format!("{name} ({role})"))
                }))
            }
            ("DELETE", ["operators", _]) => {
                let id = id(1)?;
                if me["id"] == id { return fail(409, "yourself") }
                done(self.work(|c| { mine(c, "", id)?; let was = db::row(c, "SELECT name FROM operators WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?; c.execute("DELETE FROM sessions WHERE operator = ?1", [id])?; c.execute("DELETE FROM operators WHERE id = ?1", [id])?; if db::setting(c, "defaultLogin")? == id.to_string() { crate::set(c, "defaultLogin", "")? } self.note(c, &who, "operator-deleted", t(&was, "name")) }))
            }
            // There is always exactly one: the master hands it over and stays an administrator.
            ("POST", ["operators", _, "master"]) => {
                let id = id(1)?;
                if !master { return fail(403, "master-only") }
                done(self.work(|c| {
                    let o = db::row(c, "SELECT name, role FROM operators WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
                    if o["role"] != "admin" { return fail(409, "master-admin") }
                    crate::set(c, "master", &id.to_string())?;
                    self.note(c, &who, "master-changed", t(&o, "name"))
                }))
            }
            ("GET", [what @ ("audit" | "logs")]) => self.log_list(what, q),
            ("GET", [what @ ("audit" | "logs"), "about"]) => self.log_about(what, q),
            ("POST", [what @ ("audit" | "logs"), "export"]) => self.log_export(what, b, &who),

            ("GET", ["settings"]) => self.work(|c| Ok(json!({ "eventDays": db::setting(c, "eventDays")?, "photoDays": db::setting(c, "photoDays")?, "visitorDays": db::setting(c, "visitorDays")?, "recordDays": db::setting(c, "recordDays")?, "recordGb": db::setting(c, "recordGb")?, "auditDays": db::setting(c, "auditDays")?, "logDays": db::setting(c, "logDays")?, "https": self.secure.0.read().unwrap_or_else(|e| e.into_inner()).config.is_some(), "terminalPort": self.terminal_port(), "addresses": net::http::addresses(), "ai": self.ai_settings(c)? }))),
            ("PUT", ["settings"]) => done(self.work(|c| {
                for k in ["eventDays", "photoDays", "visitorDays", "recordDays", "recordGb", "auditDays", "logDays"] { if let Some(n) = b[k].as_i64() { crate::set(c, k, &n.clamp(0, 36500).to_string())? } }
                self.note(c, &who, "settings-changed", &b.as_object().map(|o| o.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join(" ")).unwrap_or_default())
            })),
            ("PUT", ["ai"]) => done(self.work(|c| { self.ai_save(c, b)?; self.note(c, &who, "ai-changed", "") })),
            ("POST", ["assistant"]) => self.assist(b),

            ("GET", ["logfiles"]) => self.logfile_state(),
            ("PUT", ["logfiles"]) => self.logfile_save(b, &who),
            ("POST", ["logfiles", "write"]) => self.logfiles_write(),

            ("GET", ["database"]) => Ok(self.database(|d| d.describe())),
            ("POST", ["database", "test"]) => db::probe(t(b, "address"), &self.folder).map(|_| Value::Null).map_err(|e| Fail(502, e)),
            ("POST", ["database", "switch"]) => { self.database(|d| d.switch())?; done(self.work(|c| self.note(c, &who, "database-switched", ""))) }
            ("PUT", ["database"]) => {
                let list: Vec<String> = [t(b, "primary"), t(b, "standby")].iter().filter(|a| !a.is_empty()).map(|a| a.to_string()).collect();
                if list.is_empty() || (list.len() == 2 && list[0] == list[1]) { return fail(400, "bad-address") }
                for a in &list { db::probe(a, &self.folder).map_err(|e| Fail(502, format!("{}: {e}", db::shown(a))))? }
                std::fs::write(self.folder.join("station.dat"), self.vault.lock(json!(list).to_string().as_bytes())).map_err(|e| Fail(500, e.to_string()))?;
                done(self.work(|c| self.note(c, &who, "database-changed", &list.iter().map(|a| db::shown(a)).collect::<Vec<_>>().join(", "))))
            }

            ("GET", ["certificate"]) => Ok(self.certificate()),
            ("PUT", ["certificate"]) => { let r = self.certificate_save(b)?; self.work(|c| self.note(c, &who, "certificate-changed", ""))?; Ok(r) }

            ("GET", ["genetec"]) => self.genetec_settings(),
            ("PUT", ["genetec"]) => { let r = self.genetec_save(b)?; self.work(|c| self.note(c, &who, "link-changed", ""))?; self.changed(); Ok(r) }
            ("GET", ["genetec", "entities"]) => self.genetec_entities(),
            ("POST", ["genetec", "people"]) => self.genetec_people(),
            ("POST", ["demo"]) => { self.demo(&who, b["ko"] == true)?; self.changed(); Ok(Value::Null) }
            _ => fail(404, "missing"),
        }
    }

    /// The first account, admin with the password admin: to be changed, and the page says so until then.
    pub(crate) fn first_account(&self, c: &Db, hash: &str) -> Result<(), Fail> {
        let id = match db::row(c, "SELECT id FROM operators WHERE name = 'admin'", ())?.and_then(|o| o["id"].as_i64()) {
            Some(id) => { c.execute("UPDATE operators SET hash = ?2, role = 'admin' WHERE id = ?1", params![id, hash])?; c.execute("DELETE FROM sessions WHERE operator = ?1", [id])?; id }
            None => { let id = c.next("operators")?; c.execute("INSERT INTO operators (id, name, hash, role) VALUES (?1, 'admin', ?2, 'admin')", params![id, hash])?; id }
        };
        // Whoever has the server's folder rules the server.
        crate::set(c, "master", &id.to_string())?;
        crate::set(c, "defaultLogin", &id.to_string())
    }
    /// From before there was a master, or after a file was changed by hand: the first account made.
    pub(crate) fn master_open(&self, c: &Db) -> Result<(), Fail> {
        let id = db::setting(c, "master")?.parse::<i64>().unwrap_or(0);
        if db::number(c, "SELECT count(*) FROM operators WHERE id = ?1 AND role = 'admin'", [id])? > 0 { return Ok(()) }
        let first = db::row(c, "SELECT id FROM operators WHERE role = 'admin' ORDER BY id LIMIT 1", ())?;
        if let Some(i) = first.and_then(|o| o["id"].as_i64()) { crate::set(c, "master", &i.to_string())? }
        Ok(())
    }
    /// For whoever forgot the password and has the server's folder: admin / admin again.
    pub fn reset_admin(&self) -> Result<(), Fail> {
        let hash = secret::hash_password("admin");
        self.work(|c| { self.first_account(c, &hash)?; self.note(c, "-", "admin-reset", "") })
    }
    fn default_password(&self, id: Option<i64>) -> Result<bool, Fail> { self.work(|c| Ok(id.is_some_and(|i| db::setting(c, "defaultLogin").is_ok_and(|d| d == i.to_string())))) }
    fn rename(&self, c: &Db, id: i64, name: &str) -> Result<(), Fail> {
        if db::number(c, "SELECT count(*) FROM operators WHERE name = ?1 AND id <> ?2", params![name, id])? > 0 { return fail(409, "name-taken") }
        c.execute("UPDATE operators SET name = ?2 WHERE id = ?1", params![id, name])?;
        Ok(())
    }
    /// Signs the account out everywhere but at `keep`.
    fn new_password(&self, c: &Db, id: i64, hash: &str, keep: &str) -> Result<(), Fail> {
        c.execute("UPDATE operators SET hash = ?2 WHERE id = ?1", params![id, hash])?;
        c.execute("DELETE FROM sessions WHERE operator = ?1 AND token <> ?2", params![id, keep])?;
        if db::setting(c, "defaultLogin")? == id.to_string() { crate::set(c, "defaultLogin", "")? }
        Ok(())
    }
    fn login(&self, b: &Value) -> Result<Value, Fail> {
        let name = t(b, "name").to_lowercase();
        {
            let tries = self.tries.lock().unwrap_or_else(|e| e.into_inner());
            if tries.get(&name).is_some_and(|(n, at)| *n >= 5 && now() - at < 30_000) { return fail(429, "too-many-tries") }
        }
        let o = self.work(|c| Ok(db::row(c, "SELECT id, name, hash, role, rights FROM operators WHERE name = ?1", [&name])?))?;
        // The same work for a name that does not exist: the time must not tell.
        const NOBODY: &str = "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        let right = secret::check_password(t(b, "password"), o.as_ref().map_or(NOBODY, |o| t(o, "hash")));
        let mut tries = self.tries.lock().unwrap_or_else(|e| e.into_inner());
        let Some(o) = o.filter(|_| right) else {
            if tries.len() > 1000 { tries.clear() }
            let e = tries.entry(name).or_insert((0, 0));
            *e = (if now() - e.1 > 30_000 { 1 } else { e.0 + 1 }, now());
            drop(tries);
            let shown: String = push::safe(t(b, "name")).chars().take(80).collect();
            self.work(|c| self.note(c, "-", "sign-in-failed", &shown))?;
            return fail(401, "wrong-password");
        };
        tries.remove(&name);
        drop(tries);
        let token = secret::token();
        self.work(|c| {
            c.execute("INSERT INTO sessions (token, operator, expires) VALUES (?1, ?2, ?3)", params![secret::sha256(&token), o["id"].as_i64(), now() + SESSION])?;
            self.note(c, &name, "signed-in", "")
        })?;
        let master = o["role"] == "admin" && self.work(|c| Ok(db::setting(c, "master")?))? == o["id"].to_string();
        Ok(json!({ "token": token, "name": o["name"], "role": o["role"], "master": master, "rights": serde_json::from_str::<Value>(t(&o, "rights")).unwrap_or_default(), "defaultPassword": self.default_password(o["id"].as_i64())? }))
    }
    /// The own name and password; an empty new password stays as it is.
    fn own_account(&self, me: &Value, b: &Value, token: &str) -> Result<Value, Fail> {
        let (id, name, pw) = (me["id"].as_i64().unwrap_or(0), name_of(b)?.to_lowercase(), t(b, "password"));
        let hash = self.work(|c| Ok(db::row(c, "SELECT hash FROM operators WHERE id = ?1", [id])?))?.unwrap_or_default();
        if !secret::check_password(t(b, "old"), t(&hash, "hash")) { return fail(403, "wrong-password") }
        if !pw.is_empty() && pw.chars().count() < 8 { return fail(400, "password-short") }
        let new = (!pw.is_empty()).then(|| secret::hash_password(pw));
        self.work(|c| {
            self.rename(c, id, &name)?;
            if let Some(h) = &new { self.new_password(c, id, h, &secret::sha256(token))? }
            self.note(c, &name, "own-account", "")?;
            Ok(json!({ "name": name }))
        })
    }

    pub(crate) fn doors(&self, c: &Db) -> Result<Vec<Value>, Fail> {
        let mut all = db::rows(c, "SELECT o.id, o.sn, o.number, o.name, o.seconds, o.sensor, o.alarm, o.camera, o.held, o.locked, COALESCE(o.mode, '') AS mode, COALESCE(o.forced, '') AS forced, o.terms, d.seen, d.simulated, d.name AS device FROM doors o JOIN devices d ON d.sn = o.sn WHERE d.approved = 1 ORDER BY o.id", ())?;
        for d in &mut all { d["online"] = json!(now() - d["seen"].as_i64().unwrap_or(0) < crate::OFFLINE_AFTER); d["rule"] = serde_json::from_str(t(d, "terms")).unwrap_or_default() }
        Ok(all)
    }
    /// A schedule that a door, a guard or a rule goes by.
    fn schedule_used(&self, c: &Db, id: i64) -> Result<bool, Fail> {
        for (sql, keys) in [("SELECT terms AS x FROM doors", vec!["open", "lock"]), ("SELECT config AS x FROM zones WHERE kind = 'guard'", vec!["auto"]), ("SELECT config AS x FROM rules", vec!["schedule"])] {
            for r in db::rows(c, sql, ())? { let v: Value = serde_json::from_str(t(&r, "x")).unwrap_or_default(); if keys.iter().any(|k| v[*k] == id) { return Ok(true) } }
        }
        Ok(false)
    }
    pub(crate) fn devices(&self, c: &Db) -> Result<Vec<Value>, Fail> {
        let mut all = db::rows(c, "SELECT sn, name, model, firmware, kind, ip, new_ip, approved, simulated, doors, seen, config, fast, (SELECT count(*) FROM device_people p WHERE p.sn = devices.sn) AS people, (SELECT count(*) FROM commands q WHERE q.sn = devices.sn AND q.state IN ('queued', 'sent')) AS waiting, (SELECT count(*) FROM commands q WHERE q.sn = devices.sn AND q.state = 'failed') AS failed FROM devices ORDER BY approved, name", ())?;
        for d in &mut all { d["online"] = json!(now() - d["seen"].as_i64().unwrap_or(0) < crate::OFFLINE_AFTER) }
        Ok(all)
    }
    /// What the monitor shows.
    fn live(&self, version: u64, after: i64) -> Result<Value, Fail> {
        self.work(|c| {
            let rows = db::rows(c, &format!("SELECT {EVENT} FROM events e WHERE e.id > ?1 ORDER BY e.id DESC LIMIT 60"), [after])?;
            let today = format!("{} 00:00:00", &local_time()[..10]);
            let n = |class: &str| db::number(c, "SELECT count(*) FROM events WHERE at >= ?1 AND class = ?2", params![today.clone(), class]);
            Ok(json!({ "version": version, "events": rows, "doors": self.doors(c)?, "devices": self.devices(c)?,
                "today": { "granted": n("granted")?, "denied": n("denied")?, "alarm": n("alarm")? }, "people": db::number(c, "SELECT count(*) FROM people WHERE active = 1 AND visitor IS NULL", ())?, "visitors": db::number(c, "SELECT count(*) FROM visitors WHERE state = 'in'", ())?, "fires": db::rows(c, "SELECT id, name, state, since FROM zones WHERE kind = 'fire' AND state <> ''", ())?, "guards": db::rows(c, "SELECT id, name, state, since FROM zones WHERE kind = 'guard' ORDER BY name, id", ())?, "database": c.describe() }))
        })
    }

    pub(crate) fn schedule_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let name = name_of(b)?;
        if id == 1 { return fail(409, "in-use") }
        let days: Vec<Vec<(String, String)>> = serde_json::from_value(b["days"].clone()).map_err(|_| Fail(400, "times".into()))?;
        let time = |x: &str| x.len() == 5 && chrono::NaiveTime::parse_from_str(x, "%H:%M").is_ok();
        if days.len() != 7 || days.iter().any(|d| d.len() > 3 || d.iter().any(|(a, z)| !time(a) || !time(z) || a >= z)) { return fail(400, "times") }
        let r = self.work(|c| {
            let id = if id == 0 { c.next("schedules")? } else { id };
            c.execute("DELETE FROM schedules WHERE id = ?1", [id])?;
            c.execute("INSERT INTO schedules (id, name, days) VALUES (?1, ?2, ?3)", params![id, &name, json!(days).to_string()])?;
            for d in db::rows(c, "SELECT sn FROM devices WHERE approved = 1 AND kind = 'acc'", ())? { self.queue(c, t(&d, "sn"), "schedules", &push::timezone(id, &days))? }
            self.note(c, who, "schedule-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
    pub(crate) fn group_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let name = name_of(b)?;
        let r = self.work(|c| {
            let id = if id == 0 { let id = c.next("access_groups")?; c.execute("INSERT INTO access_groups (id, name) VALUES (?1, ?2)", params![id, &name])?; id } else { c.execute("UPDATE access_groups SET name = ?2 WHERE id = ?1", params![id, &name])?; id };
            c.execute("DELETE FROM group_doors WHERE grp = ?1", [id])?;
            for d in b["doors"].as_array().into_iter().flatten() {
                let (door, schedule) = (d["door"].as_i64().unwrap_or(0), d["schedule"].as_i64().unwrap_or(1));
                if db::number(c, "SELECT count(*) FROM schedules WHERE id = ?1", [schedule])? == 0 || db::number(c, "SELECT count(*) FROM doors WHERE id = ?1", [door])? == 0 { return fail(404, "missing") }
                c.execute("INSERT INTO group_doors (grp, door, schedule) VALUES (?1, ?2, ?3)", params![id, door, schedule])?;
            }
            if let Some(floors) = b["floors"].as_array() {
                c.execute("DELETE FROM group_floors WHERE grp = ?1", [id])?;
                for f in floors {
                    let (lift, floor, schedule) = (f["lift"].as_i64().unwrap_or(0), f["floor"].as_i64().unwrap_or(0), f["schedule"].as_i64().unwrap_or(1));
                    if db::number(c, "SELECT count(*) FROM schedules WHERE id = ?1", [schedule])? == 0 || db::number(c, "SELECT count(*) FROM zones WHERE id = ?1 AND kind = 'lift'", [lift])? == 0 { return fail(404, "missing") }
                    c.execute("INSERT INTO group_floors (grp, lift, floor, schedule) VALUES (?1, ?2, ?3, ?4)", params![id, lift, floor, schedule])?;
                }
            }
            for p in db::rows(c, "SELECT person FROM person_groups WHERE grp = ?1", [id])? { self.sync_user(c, p["person"].as_i64().unwrap_or(0))? }
            self.note(c, who, "group-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
}
