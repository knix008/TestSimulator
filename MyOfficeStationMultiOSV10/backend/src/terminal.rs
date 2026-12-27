//! What terminals ask for: they connect to us (HTTP, /iclock/…), report events and fetch commands.
use crate::db::Db;
use crate::{db, fail, now, params, push, secret, Fail, Station};
use net::http::{Request, Response};
use serde_json::Value;

const MOST_WAITING: i64 = 100;
const MOST_TRIES: i64 = 3;

fn ok(body: impl Into<Vec<u8>>) -> Response {
    Response::text(200, body)
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}

impl Station {
    pub fn terminal(&self, r: &Request) -> Response {
        self.work(|c| self.terminal_answer(c, r)).unwrap_or_else(|Fail(status, why)| Response::text(status, why))
    }

    /// A terminal is believed when it shows its token, or when it calls from the address it had when
    /// it was approved. A known serial number from elsewhere waits for an operator.
    fn known(&self, c: &Db, r: &Request, d: &Value) -> Result<bool, Fail> {
        if d["approved"] != 1 {
            return Ok(false);
        }
        let sn = text(d, "sn");
        let right = push::token(text(d, "registry"), sn, text(d, "session"));
        let token = r.cookie("token").is_some_and(|t| secret::same(&t.to_ascii_lowercase(), &right));
        if !token && text(d, "ip") != r.peer {
            if text(d, "new_ip") != r.peer {
                c.execute("UPDATE devices SET new_ip = ?2 WHERE sn = ?1", params![sn, &r.peer])?;
                self.changed();
            }
            return Ok(false);
        }
        let was = d["seen"].as_i64().unwrap_or(0);
        c.execute("UPDATE devices SET seen = ?2, new_ip = '' WHERE sn = ?1", params![sn, now()])?;
        if now() - was > crate::OFFLINE_AFTER {
            self.changed();
        }
        Ok(true)
    }

    fn terminal_answer(&self, c: &Db, r: &Request) -> Result<Response, Fail> {
        let sn = r.q("SN");
        if !push::serial_ok(sn) {
            return fail(400, "no serial number");
        }
        let body = String::from_utf8_lossy(&r.body);
        let what = r.path.strip_prefix("iclock/").unwrap_or("");
        let find = || db::row(c, "SELECT * FROM devices WHERE sn = ?1", [sn]);
        let Some(mut d) = find()? else {
            if db::number(c, "SELECT count(*) FROM devices WHERE approved = 0", ())? >= MOST_WAITING {
                return fail(403, "too many terminals are waiting");
            }
            let acc = what == "registry" || r.q("DeviceType").eq_ignore_ascii_case("acc") || r.q("pushver").starts_with('3');
            c.execute("INSERT INTO devices (sn, name, model, firmware, kind, ip, new_ip, approved, simulated, registry, session, doors, seen) VALUES (?1, ?1, '', '', ?2, ?3, '', 0, 0, ?4, ?5, 1, ?6)", params![sn, if acc { "acc" } else { "att" }, &r.peer, &secret::token()[..32], &secret::token()[..32], now()])?;
            if r.q("Bundle") == "1" { c.execute("UPDATE devices SET fast = 1 WHERE sn = ?1", [sn])?; }
            self.changed();
            if what == "registry" {
                self.describe(c, sn, &body)?;
                return fail(406, "waiting for approval");
            }
            return Ok(ok("OK"));
        };
        if r.q("Bundle") == "1" && d["fast"] != 1 {
            c.execute("UPDATE devices SET fast = 1 WHERE sn = ?1", [sn])?;
            d["fast"] = serde_json::json!(1);
        }
        let known = self.known(c, r, &d)?;
        if !known {
            if d["approved"] != 1 {
                c.execute("UPDATE devices SET seen = ?2, ip = ?3 WHERE sn = ?1", params![sn, now(), &r.peer])?;
            }
            return match what {
                "registry" => {
                    if d["approved"] != 1 {
                        self.describe(c, sn, &body)?;
                    }
                    fail(406, "waiting for approval")
                }
                "cdata" if r.method == "GET" => Ok(ok("OK")),
                // Nothing is taken from it and nothing given: it keeps its records and tries again.
                _ => fail(403, "waiting for approval"),
            };
        }
        match (r.method.as_str(), what) {
            ("GET", "cdata") if text(&d, "kind") == "att" => Ok(ok(push::attendance_options(sn, chrono::Local::now().offset().local_minus_utc() / 3600))),
            ("GET", "cdata") => {
                self.remind(c, sn)?;
                Ok(ok(push::registry_options(text(&d, "registry"), text(&d, "session")) + if self.must_ask(c)? { "AutoServerMode=1\n" } else { "" } + if d["fast"] == 1 { "Bundle=1\n" } else { "" }))
            }
            // May they? Somebody stands at the door and waits.
            ("POST", "cdata") if r.q("AuthType") == "device" => {
                let Some(f) = push::records(&body).into_iter().next() else { return fail(400, "who?") };
                let g = |k: &str| f.get(k).map_or("", String::as_str);
                let number = g("eventaddr").parse().unwrap_or(1).max(1);
                let floor = g("floor").parse().unwrap_or(0);
                // The text of a QR code: whose it is, only the server knows.
                let (event, pin) = if g("qr").is_empty() { (self.judge(c, sn, number, g("pin"), &push::method(g("verifytype")), floor)?, g("pin").to_string()) } else { self.pass_shown(c, sn, number, g("qr"), floor)? };
                if event == 0 { if let Some(o) = db::row(c, "SELECT id FROM doors WHERE sn = ?1 AND number = ?2", params![sn, number])? { self.promise(o["id"].as_i64().unwrap_or(0), &pin) } }
                Ok(ok(if g("qr").is_empty() { push::verdict(event) } else if event == 0 { push::welcome(&pin) } else { format!("{}pin={pin}\r\n", push::verdict(event)) }))
            }
            (_, "registry") => {
                // It has shown itself to speak the access control kind.
                if text(&d, "kind") != "acc" {
                    c.execute("UPDATE devices SET kind = 'acc' WHERE sn = ?1", [sn])?;
                }
                self.describe(c, sn, &body)?;
                d = find()?.ok_or(Fail(404, "gone".into()))?;
                Ok(ok(format!("RegistryCode={}", text(&d, "registry"))))
            }
            (_, "push") => Ok(ok(push::push_options(text(&d, "session")))),
            (_, "ping") => Ok(ok("OK")),
            (_, "rtdata") => {
                use chrono::{Datelike, Local, Timelike, Utc};
                let t = Utc::now();
                let s = push::terminal_seconds(t.year().into(), t.month().into(), t.day().into(), t.hour().into(), t.minute().into(), t.second().into());
                Ok(ok(format!("DateTime={s},ServerTZ={}", Local::now().format("%z"))))
            }
            ("GET", "bundle") => self.bundle_out(c, &d, r.q("after").parse().unwrap_or(0)),
            ("POST", "bundle") => self.bundle_in(c, &d, r),
            ("GET", "getrequest") => Ok(ok(self.hand_out(c, sn, text(&d, "kind"))?)),
            ("POST", "devicecmd") => {
                self.results(c, sn, &body)?;
                Ok(ok("OK"))
            }
            ("POST", "cdata" | "querydata") => self.report(c, &d, r, &body),
            _ => fail(404, "unknown"),
        }
    }

    fn describe(&self, c: &Db, sn: &str, body: &str) -> Result<(), Fail> {
        let f = push::fields(body, ',');
        let g = |k: &str| f.get(k).map(|v| push::safe(v).chars().take(80).collect::<String>()).unwrap_or_default();
        let doors = g("lockcount").parse::<i64>().unwrap_or(1).clamp(1, 32);
        for (column, v) in [("model", g("devicename")), ("firmware", g("firmver"))] {
            if !v.is_empty() { c.execute(&format!("UPDATE devices SET {column} = ?2 WHERE sn = ?1"), params![sn, v])?; }
        }
        c.execute("UPDATE devices SET doors = ?2 WHERE sn = ?1", params![sn, doors])?;
        if db::number(c, "SELECT approved FROM devices WHERE sn = ?1", [sn])? == 1 {
            self.make_doors(c, sn)?;
        }
        self.changed();
        Ok(())
    }
    pub(crate) fn make_doors(&self, c: &Db, sn: &str) -> Result<(), Fail> {
        let d = db::row(c, "SELECT name, doors FROM devices WHERE sn = ?1", [sn])?.ok_or(Fail(404, "no such terminal".into()))?;
        let n = d["doors"].as_i64().unwrap_or(1);
        for i in 1..=n {
            let name = if n == 1 { text(&d, "name").to_string() } else { format!("{} {i}", text(&d, "name")) };
            if db::number(c, "SELECT count(*) FROM doors WHERE sn = ?1 AND number = ?2", params![sn, i])? == 0 {
                c.execute("INSERT INTO doors (id, sn, number, name, seconds, sensor, alarm, camera) VALUES (?1, ?2, ?3, ?4, 5, 0, 0, 0)", params![c.next("doors")?, sn, i, name])?;
            }
        }
        Ok(())
    }

    /// The next commands. People travel as "@user:id" and are written out only now, so that no
    /// photo or PIN lies unencrypted in the list of commands.
    fn hand_out(&self, c: &Db, sn: &str, kind: &str) -> Result<String, Fail> {
        for (state, sign) in [("failed", ">="), ("queued", "<")] {
            c.execute(&format!("UPDATE commands SET state = '{state}' WHERE sn = ?1 AND state = 'sent' AND sent < ?3 AND tries {sign} ?2"), params![sn, MOST_TRIES, now() - 60_000])?;
        }
        let mut out = String::new();
        for q in db::rows(c, "SELECT id, body FROM commands WHERE sn = ?1 AND state = 'queued' ORDER BY id LIMIT 40", [sn])? {
            let (id, t) = (q["id"].as_i64().unwrap_or(0), text(&q, "body"));
            let full = match t.split_once(':') {
                Some(("@user", u)) => self.person(c, u.parse().unwrap_or(0))?.map(|p| push::user(kind, &p)),
                Some(("@photo", u)) => self.photo(c, u.parse().unwrap_or(0))?.map(|(pin, b)| push::photo(kind, &pin, &b)),
                Some(("@print", u)) => { let id = u.parse().unwrap_or(0); match (db::row(c, "SELECT pin FROM people WHERE id = ?1", [id])?, self.print(c, id)?) { (Some(p), Some(x)) => Some(push::face_print(text(&p, "pin"), &push::print_text(&x))), _ => None } }
                _ => Some(t.to_string()),
            };
            match full {
                None => { c.execute("UPDATE commands SET state = 'done' WHERE id = ?1", [id])?; }
                Some(f) => {
                    out += &format!("C:{id}:{f}\n");
                    c.execute("UPDATE commands SET state = 'sent', sent = ?2, tries = tries + 1 WHERE id = ?1", params![id, now()])?;
                }
            }
            // Photos are large: a terminal's memory is not.
            if out.len() > 700_000 {
                break;
            }
        }
        Ok(if out.is_empty() { "OK".into() } else { out })
    }

    fn results(&self, c: &Db, sn: &str, body: &str) -> Result<(), Fail> {
        // "ID=1&Return=0&CMD=…", one a line; some firmware writes one value a line instead.
        let mut all: Vec<(i64, i64)> = vec![];
        let mut id = None;
        for part in body.split(['&', '\n', '\r']) {
            match part.trim().split_once('=') {
                Some(("ID", v)) => id = v.parse().ok(),
                Some(("Return", v)) => if let Some(i) = id.take() { all.push((i, v.parse().unwrap_or(-1))) },
                _ => {}
            }
        }
        for (id, ret) in all {
            c.execute("UPDATE commands SET state = ?3, ret = ?4 WHERE id = ?1 AND sn = ?2", params![id, sn, if ret >= 0 { "done" } else { "failed" }, ret])?;
        }
        self.changed();
        Ok(())
    }

    fn report(&self, c: &Db, d: &Value, r: &Request, body: &str) -> Result<Response, Fail> {
        let sn = text(d, "sn");
        match r.q("table").to_ascii_lowercase().as_str() {
            "rtlog" => {
                for f in push::records(body) {
                    self.event(c, d, &f)?;
                }
                Ok(ok("OK"))
            }
            "rtstate" => {
                for f in push::records(body) {
                    for door in db::rows(c, "SELECT id, number, name, sensor, alarm FROM doors WHERE sn = ?1", [sn])? {
                        let (sensor, alarm) = push::door_state(&f, door["number"].as_u64().unwrap_or(1) as u32);
                        if door["sensor"] != sensor || door["alarm"] != alarm {
                            c.execute("UPDATE doors SET sensor = ?2, alarm = ?3 WHERE id = ?1", params![door["id"].as_i64(), sensor, alarm])?;
                            if sensor == 2 && door["sensor"] != 2 { self.seen_open(c, door["id"].as_i64().unwrap_or(0), text(&door, "name"), false)? }
                            self.changed();
                        }
                    }
                }
                Ok(ok("OK"))
            }
            "attlog" => {
                let mut n = 0;
                for l in body.lines().filter(|l| !l.trim().is_empty()) {
                    let p: Vec<&str> = l.split('\t').collect();
                    let g = |i: usize| p.get(i).map_or("", |v| v.trim()).to_string();
                    let f = [("pin", g(0)), ("time", g(1)), ("inoutstatus", g(2)), ("verifytype", g(3)), ("event", "0".into())].into_iter().map(|(k, v)| (k.to_string(), v)).collect();
                    self.event(c, d, &f)?;
                    n += 1;
                }
                Ok(ok(format!("OK: {n}")))
            }
            "tabledata" => {
                let name = r.q("tablename").to_ascii_lowercase();
                let all = push::records(body);
                match name.as_str() {
                    "transaction" => for f in &all { self.event(c, d, f)? },
                    "user" => for f in &all { self.introduced(c, sn, f)? },
                    "terminallog" => self.terminal_log(c, sn, &all)?,
                    "biophoto" | "userpic" => for f in &all { self.enrolled(c, sn, f)? },
                    _ => {}
                }
                Ok(ok(format!("{name}={}", all.len())))
            }
            _ => Ok(ok("OK")),
        }
    }

    /// Somebody was registered at our own face terminal, where they agreed to their picture. New
    /// people may not enter anywhere yet: that takes a group. Other terminals do not send `enrolled`.
    pub(crate) fn introduced(&self, c: &Db, sn: &str, f: &push::Fields) -> Result<(), Fail> {
        let g = |k: &str| f.get(k).map_or("", String::as_str);
        let (pin, name) = (g("pin"), push::safe(g("name")).chars().take(80).collect::<String>());
        if g("enrolled") != "1" || g("consent") != "1" || !push::pin_ok(pin) || name.is_empty() { return Ok(()) }
        let there = |c: &Db| -> Result<(), Fail> {
            // The terminal holds this face: when the person goes here, it goes there too.
            if db::number(c, "SELECT count(*) FROM device_people WHERE sn = ?1 AND pin = ?2", params![sn, pin])? == 0 { c.execute("INSERT INTO device_people (sn, pin) VALUES (?1, ?2)", params![sn, pin])?; }
            Ok(())
        };
        match db::row(c, "SELECT id, name FROM people WHERE pin = ?1", [pin])? {
            // The number belongs to somebody else here: nobody gets another person's face.
            Some(u) if text(&u, "name") != name => self.note(c, sn, "person-refused", pin),
            Some(u) => { c.execute("UPDATE people SET consent = ?2 WHERE id = ?1 AND consent IS NULL", params![u["id"].as_i64(), crate::local_time()])?; there(c) }
            None => {
                c.execute("INSERT INTO people (id, pin, name, department, card, starts, ends, active, consent, since) VALUES (?1, ?2, ?3, '', '', '', '', 1, ?4, ?5)", params![c.next("people")?, pin, name, crate::local_time(), &crate::local_time()[..10]])?;
                there(c)?;
                self.changed();
                self.note(c, sn, "person-from-terminal", pin)
            }
        }
    }

    /// A face taken at the terminal is kept only for somebody known whose consent is recorded.
    pub(crate) fn enrolled(&self, c: &Db, sn: &str, f: &push::Fields) -> Result<(), Fail> {
        use base64::Engine;
        let (pin, content) = (f.get("pin").map_or("", String::as_str), f.get("content").map_or("", String::as_str));
        let photo = base64::engine::general_purpose::STANDARD.decode(content).ok().filter(|b| b.starts_with(&[0xff, 0xd8]));
        let who = db::row(c, "SELECT id, name FROM people WHERE pin = ?1 AND consent IS NOT NULL", [pin])?.filter(|u| f.get("name").is_none_or(|n| n == text(u, "name")));
        match (who, photo) {
            (Some(u), Some(b)) => {
                let id = u["id"].as_i64().unwrap_or(0);
                c.execute("UPDATE people SET photo = ?2, features = NULL, face_state = '' WHERE id = ?1", params![id, self.vault.lock(&b)])?;
                // Several looks at the living face: better than what the photo alone would give.
                if let Some(p) = f.get("print").and_then(|p| push::print_of(p)) { self.keep_print(c, id, &p)? }
                for o in db::rows(c, "SELECT sn, kind FROM devices WHERE approved = 1 AND sn <> ?1", [sn])? { self.sync_user_on(c, text(&o, "sn"), text(&o, "kind"), id)?; }
                self.changed();
                self.note(c, sn, "photo-from-terminal", pin)
            }
            _ => self.note(c, sn, "photo-refused", pin),
        }
    }

    fn event(&self, c: &Db, d: &Value, f: &push::Fields) -> Result<(), Fail> {
        let g = |k: &str| f.get(k).map_or("", String::as_str);
        let time = g("time");
        if chrono::NaiveDateTime::parse_from_str(time, "%Y-%m-%d %H:%M:%S").is_err() {
            return Ok(());
        }
        let (sn, code) = (text(d, "sn"), g("event").parse::<i64>().unwrap_or(-1));
        let number = g("eventaddr").parse::<i64>().unwrap_or(1).max(1);
        let place = db::row(c, "SELECT id, name, camera, terms, opened FROM doors WHERE sn = ?1 AND number = ?2", params![sn, number])?.unwrap_or(Value::Null);
        let door = text(&place, "name");
        let pin: String = push::safe(g("pin")).chars().take(32).collect();
        let pin = if pin == "0" { String::new() } else { pin };
        let name = db::row(c, "SELECT name FROM people WHERE pin = ?1", [&pin])?.map_or(String::new(), |v| text(&v, "name").to_string());
        // Terminals send again what they are not sure of.
        if db::number(c, "SELECT count(*) FROM events WHERE sn = ?1 AND at = ?2 AND event = ?3 AND pin = ?4 AND idx = ?5", params![sn, time, code, &pin, g("index")])? > 0 {
            return Ok(());
        }
        let (id, class) = (c.next("events")?, push::class(code));
        c.execute("INSERT INTO events (id, at, sn, device, door, pin, name, event, class, method, direction, idx, note) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![id, time, sn, text(d, "name"), door, &pin, &name, code, class, push::method(g("verifytype")).join(","), g("inoutstatus").parse::<i64>().unwrap_or(0), g("index"), self.floor_name(c, &place, g("floor"))?])?;
        if class != "info" { if let Some(camera) = place["camera"].as_i64().filter(|i| *i > 0) { self.take_picture(id, camera); self.record_event(camera, id) } }
        if class == "granted" && !pin.is_empty() && place.is_object() { self.passed(c, &place, &pin, &name, time)? }
        if class == "granted" && !pin.is_empty() && place.is_object() { self.entered(c, &place, text(d, "name"), &pin, &name, time)? }
        if code == 221 { self.input(c, sn, number)? }
        if code == 102 { self.seen_open(c, place["id"].as_i64().unwrap_or(0), door, true)? }
        if !g("cardno").is_empty() && g("cardno") != "0" { self.lost_card(c, g("cardno"), text(d, "name"), door)? }
        self.changed();
        Ok(())
    }
}
