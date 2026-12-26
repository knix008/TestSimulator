//! Visitors: announced beforehand or at the desk, with a host, a group and a time. While they are
//! here they are people like any other to the terminals; afterwards nothing of them stays there.
use crate::db::{self, Db};
use crate::zones::Own;
use crate::{fail, local_time, params, push, Fail, Station};
use push::own;
use serde_json::{json, Value};

/// Visitors get numbers from here on, away from those of the staff.
const FIRST_PIN: i64 = 900_000_001;

fn t<'a>(b: &'a Value, k: &str) -> &'a str { b[k].as_str().unwrap_or("").trim() }
fn time_ok(v: &str) -> bool { v.len() == 16 && chrono::NaiveDateTime::parse_from_str(v, "%Y-%m-%d %H:%M").is_ok() }

impl Station {
    pub(crate) fn visitors(&self, c: &Db) -> Result<Vec<Value>, Fail> {
        let mut all = db::rows(c, "SELECT v.id, v.name, v.company, v.host, p.name AS host_name, v.purpose, v.starts, v.ends, v.grp, v.card, v.pin, v.state, v.arrived, v.departed FROM visitors v LEFT JOIN people p ON p.id = v.host ORDER BY v.starts DESC, v.id DESC LIMIT 500", ())?;
        let n = &local_time()[..16];
        for v in &mut all { v["late"] = json!(t(v, "state") == "in" && t(v, "ends") < n) }
        Ok(all)
    }
    pub(crate) fn visitor_phone(&self, c: &Db, id: i64) -> Result<String, Fail> {
        Ok(db::blob(c, "SELECT phone FROM visitors WHERE id = ?1", [id])?.and_then(|b| self.vault.unlock(&b)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default())
    }
    pub(crate) fn visitor_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let short = |k: &str| push::safe(t(b, k)).chars().take(80).collect::<String>();
        let (name, company, purpose, card, phone) = (short("name"), short("company"), short("purpose"), t(b, "card"), short("phone"));
        let (starts, ends) = (t(b, "starts").replace('T', " "), t(b, "ends").replace('T', " "));
        if name.is_empty() { return fail(400, "name-missing") }
        if !time_ok(&starts) || !time_ok(&ends) || ends <= starts { return fail(400, "dates") }
        if !card.bytes().all(|x| x.is_ascii_digit()) || card.len() > 20 { return fail(400, "card") }
        let (host, grp) = (b["host"].as_i64().unwrap_or(0), b["grp"].as_i64().unwrap_or(0));
        let r = self.work(|c| {
            if db::number(c, "SELECT count(*) FROM people WHERE id = ?1 AND visitor IS NULL", [host])? == 0 { return fail(400, "visitor-host") }
            if self.blocked(c, card)? { return fail(409, "card-blocked") }
            if grp != 0 && db::number(c, "SELECT count(*) FROM access_groups WHERE id = ?1", [grp])? == 0 { return fail(404, "missing") }
            let id = if id == 0 {
                let id = c.next("visitors")?;
                c.execute("INSERT INTO visitors (id, name, company, phone, host, purpose, starts, ends, grp, card, pin, state, arrived, departed) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, '', 'expected', '', '')", params![id, &name, &company, (!phone.is_empty()).then(|| self.vault.lock(phone.as_bytes())), host, &purpose, &starts, &ends, grp, card])?;
                id
            } else {
                let old = db::row(c, "SELECT state FROM visitors WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
                if !["expected", "in"].contains(&t(&old, "state")) { return fail(409, "visitor-over") }
                c.execute("UPDATE visitors SET name = ?2, company = ?3, phone = ?4, host = ?5, purpose = ?6, starts = ?7, ends = ?8, grp = ?9, card = ?10 WHERE id = ?1", params![id, &name, &company, (!phone.is_empty()).then(|| self.vault.lock(phone.as_bytes())), host, &purpose, &starts, &ends, grp, card])?;
                if t(&old, "state") == "in" { self.admit(c, id)? }
                id
            };
            self.note(c, who, "visitor-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
    /// The visitor's record as a person of the terminals, made or brought up to date.
    fn admit(&self, c: &Db, id: i64) -> Result<(), Fail> {
        let v = db::row(c, "SELECT * FROM visitors WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        let card = t(&v, "card");
        if !card.is_empty() && db::number(c, "SELECT count(*) FROM people WHERE card = ?1 AND (visitor IS NULL OR visitor <> ?2)", params![card, id])? > 0 { return fail(409, "card-taken") }
        let (from, to) = (&t(&v, "starts")[..10], &t(&v, "ends")[..10]);
        let today = local_time()[..10].to_string();
        let from = if today.as_str() < from { today.as_str() } else { from };
        let person = match db::row(c, "SELECT id FROM people WHERE visitor = ?1", [id])?.and_then(|p| p["id"].as_i64()) {
            Some(p) => { c.execute("UPDATE people SET name = ?2, department = ?3, card = ?4, starts = ?5, ends = ?6, active = 1 WHERE id = ?1", params![p, t(&v, "name"), t(&v, "company"), card, from, to])?; p }
            None => {
                let mut pin = FIRST_PIN - 1 + c.next("visitor-pins")?;
                while db::number(c, "SELECT count(*) FROM people WHERE pin = ?1", [pin.to_string()])? > 0 { pin = FIRST_PIN - 1 + c.next("visitor-pins")? }
                let p = c.next("people")?;
                c.execute("INSERT INTO people (id, pin, name, department, card, starts, ends, active, visitor) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8)", params![p, pin.to_string(), t(&v, "name"), t(&v, "company"), card, from, to, id])?;
                c.execute("UPDATE visitors SET pin = ?2 WHERE id = ?1", params![id, pin.to_string()])?;
                p
            }
        };
        c.execute("DELETE FROM person_groups WHERE person = ?1", [person])?;
        if let Some(g) = v["grp"].as_i64().filter(|g| *g > 0) { c.execute("INSERT INTO person_groups (person, grp) VALUES (?1, ?2)", params![person, g])?; }
        self.sync_user(c, person)
    }
    fn dismiss(&self, c: &Db, id: i64) -> Result<(), Fail> {
        for p in db::rows(c, "SELECT id, pin FROM people WHERE visitor = ?1", [id])? {
            self.remove_everywhere(c, t(&p, "pin"))?;
            c.execute("DELETE FROM presence WHERE pin = ?1", [t(&p, "pin")])?;
            for sql in ["DELETE FROM person_groups WHERE person = ?1", "DELETE FROM people WHERE id = ?1"] { c.execute(sql, [p["id"].as_i64()])?; }
        }
        Ok(())
    }
    pub(crate) fn visitor_move(&self, c: &Db, id: i64, what: &str, who: &str) -> Result<(), Fail> {
        let v = db::row(c, "SELECT v.name, v.company, v.state, v.ends, v.pin, p.name AS host_name FROM visitors v LEFT JOIN people p ON p.id = v.host WHERE v.id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        let state = match (t(&v, "state"), what) {
            ("expected", "arrive") => {
                if t(&v, "ends") < &local_time()[..16] { return fail(409, "visitor-late") }
                self.admit(c, id)?;
                c.execute("UPDATE visitors SET arrived = ?2 WHERE id = ?1", params![id, local_time()])?;
                "in"
            }
            ("in", "leave") => { self.dismiss(c, id)?; c.execute("UPDATE visitors SET departed = ?2 WHERE id = ?1", params![id, local_time()])?; "out" }
            ("expected", "cancel") => "cancelled",
            _ => return fail(409, "visitor-over"),
        };
        c.execute("UPDATE visitors SET state = ?2 WHERE id = ?1", params![id, state])?;
        if state != "cancelled" {
            let pin = db::row(c, "SELECT pin FROM visitors WHERE id = ?1", [id])?.map_or(String::new(), |r| t(&r, "pin").into());
            self.own_event(c, &Own { code: if state == "in" { own::VISITOR_IN } else { own::VISITOR_OUT }, device: "", door: "", pin: &pin, name: t(&v, "name"), note: &format!("{} → {}", t(&v, "company"), t(&v, "host_name")) })?;
        }
        self.note(c, who, match state { "in" => "visitor-in", "out" => "visitor-out", _ => "visitor-cancelled" }, t(&v, "name"))
    }
    pub(crate) fn visitor_delete(&self, c: &Db, id: i64, who: &str) -> Result<(), Fail> {
        let v = db::row(c, "SELECT name, state FROM visitors WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        if t(&v, "state") == "in" { return fail(409, "in-use") }
        c.execute("DELETE FROM visitors WHERE id = ?1", [id])?;
        self.note(c, who, "visitor-deleted", t(&v, "name"))
    }
    /// Whose time is over opens no door any more, to the minute. That they are still here is said once.
    pub(crate) fn visitors_end(&self) {
        let r = self.work(|c| {
            let mut n = 0;
            for v in db::rows(c, "SELECT v.id, v.name, v.pin, v.company, p.name AS host_name, u.id AS person FROM visitors v JOIN people u ON u.visitor = v.id LEFT JOIN people p ON p.id = v.host WHERE v.state = 'in' AND v.ends < ?1 AND u.active = 1", [&local_time()[..16]])? {
                c.execute("UPDATE people SET active = 0 WHERE id = ?1", [v["person"].as_i64()])?;
                self.remove_everywhere(c, t(&v, "pin"))?;
                self.own_event(c, &Own { code: own::OVERSTAY, device: "", door: "", pin: t(&v, "pin"), name: t(&v, "name"), note: &format!("{} → {}", t(&v, "company"), t(&v, "host_name")) })?;
                n += 1;
            }
            Ok(n)
        });
        match r { Ok(n) if n > 0 => self.changed(), Err(Fail(_, e)) => eprintln!("visitors: {e}"), _ => {} }
    }
}

#[cfg(test)]
#[test]
fn a_visitor_whose_time_is_over_opens_nothing() {
    let d = tempfile::tempdir().unwrap();
    let s = Station::open(d.path(), vec![]).unwrap();
    s.demo("x", false).unwrap();
    let (host, grp) = s.work(|c| Ok((db::number(c, "SELECT min(id) FROM people", ())?, db::number(c, "SELECT min(id) FROM access_groups", ())?))).unwrap();
    let at = |m: i64| (chrono::Local::now() + chrono::Duration::minutes(m)).format("%Y-%m-%d %H:%M").to_string();
    let id = s.visitor_save(0, &json!({ "name": "G", "host": host, "grp": grp, "starts": at(-9), "ends": at(9) }), "x").unwrap()["id"].as_i64().unwrap();
    let count = |sql: &str| s.work(|c| Ok(db::number(c, sql, ())?)).unwrap();
    s.work(|c| s.visitor_move(c, id, "arrive", "x")).unwrap();
    s.visitors_end();
    assert_eq!((count("SELECT count(*) FROM people WHERE visitor IS NOT NULL AND active = 1"), count("SELECT count(*) FROM events WHERE event = 912")), (1, 0));
    s.work(|c| Ok(c.execute("UPDATE visitors SET ends = ?1", [at(-1)])?)).unwrap();
    // Said once.
    s.visitors_end();
    s.visitors_end();
    assert_eq!((count("SELECT count(*) FROM people WHERE visitor IS NOT NULL AND active = 1"), count("SELECT count(*) FROM device_people WHERE pin LIKE '900%'"), count("SELECT count(*) FROM events WHERE event = 912")), (0, 0, 1));
}
