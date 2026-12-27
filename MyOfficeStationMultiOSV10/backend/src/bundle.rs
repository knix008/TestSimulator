//! Between the server and terminals of our own: everybody at once, both ways, and the terminals'
//! logs. Other makers' terminals never ask for this; they get the usual commands, one by one.
use crate::api::t;
use crate::db::{self, Db};
use crate::{fail, params, push, Fail, Station};
use net::http::{Request, Response};
use serde_json::{json, Value};

/// People, and about how many bytes, in one answer.
const PEOPLE: usize = 400;
const BYTES: usize = 6 << 20;

impl Station {
    /// The people of a terminal after number `after`, as the commands they would have been, with
    /// photo or numbers. The first answer has the schedules too.
    pub(crate) fn bundle_out(&self, c: &Db, d: &Value, after: i64) -> Result<Response, Fail> {
        let (sn, kind) = (t(d, "sn"), t(d, "kind"));
        let mut schedules = vec![];
        if after == 0 {
            for s in db::rows(c, "SELECT id, days FROM schedules", ())? {
                let days: Vec<Vec<(String, String)>> = serde_json::from_str(t(&s, "days")).unwrap_or_default();
                schedules.push(push::timezone(s["id"].as_i64().unwrap_or(1), &days));
            }
        }
        let (mut people, mut size, mut next) = (vec![], 0, 0);
        for u in db::rows(c, &format!("SELECT u.id FROM people u JOIN device_people p ON p.pin = u.pin WHERE p.sn = ?1 AND u.id > ?2 ORDER BY u.id LIMIT {}", PEOPLE + 1), params![sn, after])? {
            if people.len() == PEOPLE || size > BYTES { break }
            let id = u["id"].as_i64().unwrap_or(0);
            next = id;
            let Some(p) = self.person(c, id)? else { continue };
            let rights: Vec<String> = self.rights(c, sn, id)?.into_iter().map(|(tz, doors)| push::authorize(&p.pin, tz, doors)).collect();
            let print = self.print(c, id)?.map(|x| push::print_text(&x));
            let photo = if print.is_none() { self.photo(c, id)?.map(|x| x.1) } else { None };
            size += 400 + print.as_ref().map_or(0, String::len) + photo.as_ref().map_or(0, String::len);
            people.push(json!({ "user": push::user(kind, &p), "rights": rights, "print": print, "photo": photo }));
        }
        // Whether anybody comes after those.
        if db::number(c, "SELECT count(*) FROM people u JOIN device_people p ON p.pin = u.pin WHERE p.sn = ?1 AND u.id > ?2", params![sn, next.max(after)])? == 0 { next = 0 }
        Ok(Response::new(200, "application/json", json!({ "schedules": schedules, "people": people, "next": next }).to_string()))
    }

    /// People registered at a terminal of ours, or those it was asked for.
    pub(crate) fn bundle_in(&self, c: &Db, d: &Value, r: &Request) -> Result<Response, Fail> {
        let v: Value = serde_json::from_slice(&r.body).map_err(|_| Fail(400, "not JSON".into()))?;
        let Some(all) = v["people"].as_array().filter(|a| a.len() <= 2000) else { return fail(400, "people?") };
        for p in all {
            let mut f = push::Fields::new();
            for k in ["pin", "name"] { f.insert(k.into(), t(p, k).into()); }
            f.insert("consent".into(), "1".into());
            f.insert("enrolled".into(), "1".into());
            self.introduced(c, t(d, "sn"), &f)?;
            if let Some(b) = p["photo"].as_str() { f.insert("content".into(), b.into()); }
            if let Some(b) = p["print"].as_str() { f.insert("print".into(), b.into()); }
            if f.contains_key("content") { self.enrolled(c, t(d, "sn"), &f)? } else { self.printed(c, t(d, "sn"), &f)? }
        }
        Ok(Response::text(200, format!("OK: {}", all.len())))
    }
    /// Numbers without a picture: for somebody who agreed, and only when they are news.
    fn printed(&self, c: &Db, sn: &str, f: &push::Fields) -> Result<(), Fail> {
        let g = |k: &str| f.get(k).map_or("", String::as_str);
        let Some(print) = push::print_of(g("print")) else { return Ok(()) };
        let Some(u) = db::row(c, "SELECT id, name FROM people WHERE pin = ?1 AND consent IS NOT NULL", [g("pin")])?.filter(|u| t(u, "name") == g("name")) else { return Ok(()) };
        let id = u["id"].as_i64().unwrap_or(0);
        if self.print(c, id)?.as_ref() == Some(&print) { return Ok(()) }
        self.keep_print(c, id, &print)?;
        for o in db::rows(c, "SELECT sn, kind FROM devices WHERE approved = 1 AND fast = 1 AND sn <> ?1", [sn])? { self.sync_user_on(c, t(&o, "sn"), t(&o, "kind"), id)?; }
        self.changed();
        self.note(c, sn, "print-from-terminal", g("pin"))
    }

    /// Lines of a terminal's own log. What came before does not come again.
    pub(crate) fn terminal_log(&self, c: &Db, sn: &str, all: &[push::Fields]) -> Result<(), Fail> {
        let mut last = db::number(c, "SELECT COALESCE(max(n), 0) FROM device_logs WHERE sn = ?1", [sn])?;
        for f in all {
            let g = |k: &str, n: usize| push::safe(f.get(k).map_or("", String::as_str)).chars().take(n).collect::<String>();
            let n = g("n", 20).parse::<i64>().unwrap_or(0);
            if n <= last || chrono::NaiveDateTime::parse_from_str(&g("at", 19), "%Y-%m-%d %H:%M:%S").is_err() { continue }
            last = n;
            c.execute("INSERT INTO device_logs (id, sn, n, at, kind, what, pin, name, detail) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)", params![c.next("device_logs")?, sn, n, g("at", 19), g("kind", 20), g("what", 40), g("pin", 32), g("name", 80), g("detail", 200)])?;
        }
        Ok(())
    }
}
