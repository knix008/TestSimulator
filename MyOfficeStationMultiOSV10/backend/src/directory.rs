//! People out of a company's directory (LDAP, Active Directory): brought in and kept up to date.
//! The directory is only read. Cards, faces and groups given here stay as they are.
use crate::db::{self, Db};
use crate::zones::t;
use crate::{fail, local_time, now, params, push, Fail, Station};
use ldap3::{LdapConn, LdapConnSettings, Scope, SearchEntry};
use serde_json::{json, Value};
use std::time::Duration;

const PAGE: i32 = 500;
const MOST: usize = 100_000;

impl Station {
    pub(crate) fn directory_settings(&self, c: &Db) -> Result<Value, Fail> {
        let mut v: Value = serde_json::from_str(&db::setting(c, "directory")?).unwrap_or(json!({ "url": "", "user": "", "base": "", "filter": "(objectClass=person)", "pin": "employeeNumber", "name": "displayName", "department": "department", "card": "", "group": 0, "off": true, "hours": 0 }));
        v["hasPassword"] = json!(!db::setting(c, "directoryPassword")?.is_empty());
        v["last"] = serde_json::from_str(&db::setting(c, "directoryLast")?).unwrap_or_default();
        Ok(v)
    }
    pub(crate) fn directory_save(&self, c: &Db, b: &Value, who: &str) -> Result<(), Fail> {
        let url = t(b, "url");
        if !url.is_empty() && !(url.starts_with("ldap://") || url.starts_with("ldaps://")) { return fail(400, "ldap-address") }
        let word = |k: &str| t(b, k).bytes().all(|x| x.is_ascii_alphanumeric() || x == b'-');
        if !url.is_empty() && (t(b, "pin").is_empty() || t(b, "name").is_empty() || !["pin", "name", "department", "card"].iter().all(|k| word(k))) { return fail(400, "ldap-fields") }
        let was = self.directory_settings(c)?;
        if was["url"] != url || was["user"] != t(b, "user") { crate::set(c, "directoryPassword", "")? }
        if !t(b, "password").is_empty() { self.seal(c, "directoryPassword", t(b, "password"))? }
        let mut v = json!({ "group": b["group"].as_i64().unwrap_or(0), "off": b["off"] == true, "hours": b["hours"].as_i64().unwrap_or(0).clamp(0, 720), "starttls": b["starttls"] == true });
        for k in ["url", "user", "base", "filter", "pin", "name", "department", "card"] { v[k] = json!(t(b, k)) }
        crate::set(c, "directory", &v.to_string())?;
        self.note(c, who, "directory-changed", url)
    }
    /// Everybody the filter finds: number, name, department, card. The second: how many were left
    /// out, as they have no usable number or name.
    fn directory_read(&self) -> Result<(Value, Vec<[String; 4]>, usize), Fail> {
        let (v, password) = self.work(|c| Ok((self.directory_settings(c)?, self.sealed(c, "directoryPassword")?)))?;
        if t(&v, "url").is_empty() { return fail(409, "no-directory") }
        let bad = |e: ldap3::LdapError| Fail(502, e.to_string());
        let how = LdapConnSettings::new().set_conn_timeout(Duration::from_secs(8)).set_starttls(v["starttls"] == true);
        let mut l = LdapConn::with_settings(how, t(&v, "url")).map_err(bad)?;
        // Without a password a server may say yes to any name: not taken for a sign-in.
        if !t(&v, "user").is_empty() {
            if password.is_empty() { return fail(400, "ldap-password") }
            l.with_timeout(Duration::from_secs(10)).simple_bind(t(&v, "user"), &password).and_then(|r| r.success()).map_err(bad)?;
        }
        let keys = ["pin", "name", "department", "card"].map(|k| t(&v, k).to_string());
        let wanted: Vec<String> = keys.iter().filter(|k| !k.is_empty()).cloned().collect();
        let (mut all, mut left, mut n) = (vec![], 0, 0);
        let pages: Vec<Box<dyn ldap3::adapters::Adapter<'_, String, Vec<String>>>> = vec![Box::new(ldap3::adapters::EntriesOnly::new()), Box::new(ldap3::adapters::PagedResults::new(PAGE))];
        let filter = if t(&v, "filter").is_empty() { "(objectClass=person)" } else { t(&v, "filter") };
        let mut s = l.with_timeout(Duration::from_secs(30)).streaming_search_with(pages, t(&v, "base"), Scope::Subtree, filter, wanted).map_err(bad)?;
        while let Some(e) = s.next().map_err(bad)? {
            n += 1;
            if n > MOST { return fail(502, "the directory holds too many entries") }
            let e = SearchEntry::construct(e);
            let get = |k: &str| e.attrs.iter().find(|(a, _)| !k.is_empty() && a.eq_ignore_ascii_case(k)).and_then(|(_, v)| v.first()).map(|v| push::safe(v).chars().take(80).collect::<String>()).unwrap_or_default();
            let one = keys.clone().map(|k| get(&k));
            let card_ok = one[3].len() <= 20 && one[3].bytes().all(|b| b.is_ascii_digit());
            if !push::pin_ok(&one[0]) || one[1].is_empty() { left += 1 } else { all.push(if card_ok { one } else { [one[0].clone(), one[1].clone(), one[2].clone(), String::new()] }) }
        }
        s.result().success().map_err(bad)?;
        let _ = l.unbind();
        Ok((v, all, left))
    }
    /// Looks only: how many there are, and the first of them.
    pub(crate) fn directory_test(&self) -> Result<Value, Fail> {
        let (_, all, left) = self.directory_read()?;
        Ok(json!({ "found": all.len(), "left": left, "first": all.iter().take(8).map(|p| json!({ "pin": p[0], "name": p[1], "department": p[2], "card": p[3] })).collect::<Vec<_>>() }))
    }
    pub(crate) fn directory_sync(&self, who: &str) -> Result<Value, Fail> {
        let r = self.directory_read().and_then(|(v, all, left)| self.directory_take(&v, &all, left, who));
        let said = match &r { Ok(v) => v.clone(), Err(e) => json!({ "problem": e.1 }) };
        self.work(|c| { let mut s = said.clone(); s["at"] = json!(local_time()); crate::set(c, "directoryLast", &s.to_string()) })?;
        self.changed();
        r
    }
    fn directory_take(&self, v: &Value, all: &[[String; 4]], left: usize, who: &str) -> Result<Value, Fail> {
        // Nobody at all is a wrong filter or a broken directory, not a company that closed.
        if all.is_empty() { return fail(409, "ldap-nobody") }
        let (group, off) = (v["group"].as_i64().unwrap_or(0), v["off"] == true);
        self.work(|c| {
            let (mut added, mut changed, mut stopped, mut cards) = (0, 0, 0, vec![]);
            let known: std::collections::HashMap<String, Value> = db::rows(c, "SELECT id, pin, name, department, card, active, source, visitor FROM people", ())?.into_iter().map(|p| (t(&p, "pin").to_string(), p)).collect();
            let group_there = group != 0 && db::number(c, "SELECT count(*) FROM access_groups WHERE id = ?1", [group])? > 0;
            let mut seen = std::collections::HashSet::new();
            let mut ways = std::collections::HashSet::new();
            for [pin, name, department, card] in all {
                if !seen.insert(pin.clone()) { continue }
                let department = &self.department(c, department, &mut ways)?;
                let old = known.get(pin);
                if old.is_some_and(|p| !p["visitor"].is_null()) { continue }
                // Somebody else's card, or a lost one, is not taken over.
                let free = card.is_empty() || (!self.blocked(c, card)? && db::number(c, "SELECT count(*) FROM people WHERE card = ?1 AND pin <> ?2", params![card, pin])? == 0);
                if !free { cards.push(pin.clone()) }
                let card = if free { card.as_str() } else { "" };
                let id = match old {
                    None => {
                        let id = c.next("people")?;
                        c.execute("INSERT INTO people (id, pin, name, department, card, starts, ends, active, since, source) VALUES (?1, ?2, ?3, ?4, ?5, '', '', 1, ?6, 'ldap')", params![id, pin, name, department, card, &local_time()[..10]])?;
                        if group_there { c.execute("INSERT INTO person_groups (person, grp) VALUES (?1, ?2)", params![id, group])?; }
                        added += 1;
                        id
                    }
                    Some(p) => {
                        let id = p["id"].as_i64().unwrap_or(0);
                        let card = if card.is_empty() { t(p, "card") } else { card };
                        // Whom this stopped before comes back; whom an operator stopped does not.
                        let back = t(p, "source") == "ldap-off";
                        if t(p, "source") != "ldap" { c.execute("UPDATE people SET source = 'ldap' WHERE id = ?1", [id])?; }
                        if t(p, "name") == name && t(p, "department") == department && t(p, "card") == card && !back { continue }
                        c.execute("UPDATE people SET name = ?2, department = ?3, card = ?4, active = ?5 WHERE id = ?1", params![id, name, department, card, back || p["active"] == 1])?;
                        changed += 1;
                        id
                    }
                };
                self.sync_user(c, id)?;
            }
            if off {
                for p in known.values().filter(|p| t(p, "source") == "ldap" && p["active"] == 1 && !seen.contains(t(p, "pin"))) {
                    c.execute("UPDATE people SET active = 0, source = 'ldap-off' WHERE id = ?1", [p["id"].as_i64()])?;
                    self.sync_user(c, p["id"].as_i64().unwrap_or(0))?;
                    stopped += 1;
                }
            }
            self.note(c, who, "directory-read", &format!("+{added} ~{changed} -{stopped}"))?;
            Ok(json!({ "found": all.len(), "added": added, "changed": changed, "stopped": stopped, "left": left, "cards": cards }))
        })
    }
    /// By the clock, when the settings want it.
    pub(crate) fn directory_tick(&self) {
        let Ok(v) = self.work(|c| self.directory_settings(c)) else { return };
        let hours = v["hours"].as_i64().unwrap_or(0);
        if hours == 0 || t(&v, "url").is_empty() { return }
        let mut at = self.directory_at.lock().unwrap_or_else(|e| e.into_inner());
        if now() - *at < hours * 3_600_000 { return }
        *at = now();
        drop(at);
        if let Err(Fail(_, e)) = self.directory_sync("-") { eprintln!("directory: {e}") }
    }
}
