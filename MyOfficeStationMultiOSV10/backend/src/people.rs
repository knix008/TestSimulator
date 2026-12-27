//! People: saved one by one or thousands at once, from a form, a file or a program.
use crate::api::{day_ok, ids, name_of, t};
use crate::db::{self, Db};
use crate::{fail, local_time, params, push, Fail, Station};
use net::logfile::cell;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

/// More changed people than this: our own terminals fetch everybody anew instead of one by one.
const MANY: usize = 40;
/// Lines at once.
const MOST: usize = 50_000;

/// What the columns of a file may be called, in either language.
const COLUMNS: [(&str, &[&str]); 13] = [
    ("pin", &["pin", "번호", "사번", "사용자 번호", "number", "id", "employee number", "employeenumber"]),
    ("name", &["name", "이름", "성명"]),
    ("department", &["department", "부서", "소속", "dept"]),
    ("title", &["title", "직위", "직급", "직책", "position"]),
    ("card", &["card", "카드", "카드 번호", "card number"]),
    ("groups", &["groups", "출입 그룹", "출입그룹", "access groups", "access group"]),
    ("starts", &["starts", "시작일", "from", "valid from"]),
    ("ends", &["ends", "종료일", "until", "to", "valid until"]),
    ("active", &["active", "사용", "출입 허용"]),
    ("password", &["password", "비밀번호", "terminal password"]),
    ("consent", &["consent", "동의"]),
    ("photo", &["photo", "사진"]),
    ("print", &["print", "얼굴 특징", "face print"]),
];

/// The cells of a text with commas, semicolons or tabs between them.
pub fn read_table(text: &str) -> Vec<Vec<String>> {
    let text = text.trim_start_matches('\u{feff}');
    let head = text.lines().next().unwrap_or("");
    let by = [',', ';', '\t'].into_iter().max_by_key(|s| head.matches(*s).count()).filter(|s| head.contains(*s)).unwrap_or(',');
    let (mut rows, mut row, mut v, mut quoted) = (vec![], vec![], String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => { v.push('"'); it.next(); }
            '"' if quoted => quoted = false,
            '"' if v.trim().is_empty() => { v.clear(); quoted = true }
            _ if quoted => v.push(c),
            '\r' => {}
            '\n' => { row.push(std::mem::take(&mut v).trim().to_string()); rows.push(std::mem::take(&mut row)); }
            _ if c == by => row.push(std::mem::take(&mut v).trim().to_string()),
            _ => v.push(c),
        }
    }
    row.push(v.trim().to_string());
    rows.push(row);
    rows.retain(|r| r.iter().any(|x| !x.is_empty()));
    rows
}
/// The lines of a file as people. "부서1, 부서2, …" or "department 1, …" are levels of one way.
fn rows_of(text: &str) -> Result<Vec<Value>, Fail> {
    let t0 = text.trim_start_matches('\u{feff}').trim_start();
    if t0.starts_with(['[', '{']) {
        let v: Value = serde_json::from_str(t0).map_err(|_| Fail(400, "file-unread".into()))?;
        let a = if v.is_array() { v } else { v["people"].clone() };
        return a.as_array().cloned().filter(|a| a.iter().all(Value::is_object)).ok_or(Fail(400, "file-unread".into()));
    }
    let mut table = read_table(text);
    if table.is_empty() { return fail(400, "file-columns") }
    let head: Vec<String> = table.remove(0).iter().map(|h| h.trim().to_lowercase()).collect();
    let key = |h: &str| COLUMNS.iter().find(|(_, n)| n.contains(&h)).map(|c| c.0);
    let level = |h: &str| ["부서", "department", "dept"].iter().any(|w| h.strip_prefix(w).is_some_and(|r| !r.trim().is_empty() && r.trim().bytes().all(|b| b.is_ascii_digit())));
    if !head.iter().any(|h| key(h) == Some("pin")) { return fail(400, "file-columns") }
    Ok(table.into_iter().map(|r| {
        let (mut m, mut way) = (Map::new(), vec![]);
        for (h, v) in head.iter().zip(&r) {
            let v = v.strip_prefix('\'').filter(|x| x.starts_with(['=', '+', '-', '@'])).unwrap_or(v);
            if level(h) { way.push(v.to_string()) } else if let Some(k) = key(h) { m.insert(k.into(), json!(v)); }
        }
        if head.iter().any(|h| level(h)) { m.insert("department".into(), json!(way.join("/"))); }
        Value::Object(m)
    }).collect())
}
fn yes(v: &Value) -> bool { match v { Value::Bool(b) => *b, Value::Number(n) => n.as_i64() != Some(0), Value::String(s) => !["0", "false", "no", "n", "off", "아니오", "중지", "x"].contains(&s.trim().to_lowercase().as_str()), _ => true } }
/// 2026-01-31, also as spreadsheets like to write it: 2026/1/31, 2026.1.31, 2026. 1. 31.
fn day(v: &str) -> String {
    let p: Vec<u32> = v.split(['-', '/', '.']).map(str::trim).filter(|x| !x.is_empty()).map_while(|x| x.parse().ok()).collect();
    if p.len() == 3 && p[0] > 1900 { format!("{:04}-{:02}-{:02}", p[0], p[1], p[2]) } else { v.trim().to_string() }
}

/// A photo, checked. None: there is none in it.
fn photo_of(b: &Value) -> Result<Option<Vec<u8>>, Fail> {
    match b["photo"].as_str() {
        Some(p) if !p.is_empty() => {
            if b["consent"] != true { return fail(400, "consent") }
            Ok(Some(STANDARD.decode(p).ok().filter(|j| j.starts_with(&[0xff, 0xd8]) && j.len() < 400_000).ok_or(Fail(400, "photo".into()))?))
        }
        _ => Ok(None),
    }
}

impl Station {
    pub(crate) fn people(&self, c: &Db) -> Result<Vec<Value>, Fail> {
        let mut all = db::rows(c, "SELECT id, pin, name, department, COALESCE(title, '') AS title, card, starts, ends, active, consent, CASE WHEN photo IS NULL THEN 0 ELSE 1 END AS photo, CASE WHEN features IS NULL THEN 0 ELSE 1 END AS features, COALESCE(face_state, '') AS face_state, CASE WHEN password IS NULL THEN 0 ELSE 1 END AS hasPassword, shift FROM people WHERE visitor IS NULL ORDER BY name, id", ())?;
        let mut links: HashMap<i64, Vec<i64>> = HashMap::new();
        for l in db::rows(c, "SELECT person, grp FROM person_groups", ())? { links.entry(l["person"].as_i64().unwrap_or(0)).or_default().push(l["grp"].as_i64().unwrap_or(0)); }
        for u in &mut all {
            u["groups"] = json!(links.remove(&u["id"].as_i64().unwrap_or(0)).unwrap_or_default());
            // Some engines answer in small letters.
            if let Some(v) = u.get("haspassword").cloned() { u["hasPassword"] = v }
            // Shown beside the photo: "none", nobody can be recognized by it.
            u["face"] = json!(i64::from(u["photo"] == 1 || u["features"] == 1 && u["face_state"] != "none"));
        }
        Ok(all)
    }

    pub(crate) fn person_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let r = self.work(|c| {
            let (id, _) = self.person_write(c, id, b, &mut HashSet::new())?;
            self.sync_user(c, id.0)?;
            self.note(c, who, "person-saved", &id.1)?;
            Ok(json!({ "id": id.0 }))
        })?;
        self.changed();
        Ok(r)
    }
    /// One person into the database. Everything is looked at before anything is written, so that a
    /// refusal leaves nothing behind. Answers (id, what to write down) and whether anything changed.
    fn person_write(&self, c: &Db, id: i64, b: &Value, known: &mut HashSet<String>) -> Result<((i64, String), bool), Fail> {
        let (pin, name) = (t(b, "pin"), name_of(b)?);
        if !push::pin_ok(pin) { return fail(400, "pin") }
        let (starts, ends) = (t(b, "starts"), t(b, "ends"));
        if !day_ok(starts) || !day_ok(ends) || (!starts.is_empty() && !ends.is_empty() && ends < starts) { return fail(400, "dates") }
        let password = b["password"].as_str();
        if password.is_some_and(|p| !p.is_empty() && !((4..=6).contains(&p.len()) && p.bytes().all(|x| x.is_ascii_digit()))) { return fail(400, "terminal-password") }
        let card = t(b, "card");
        if !card.bytes().all(|x| x.is_ascii_digit()) || card.len() > 20 { return fail(400, "card") }
        // A photo needs consent; without consent no photo stays.
        let (consent, photo) = (b["consent"] == true, photo_of(b)?);
        let print = t(b, "print");
        let print = if consent && !print.is_empty() { Some(push::print_of(print).ok_or(Fail(400, "photo".into()))?) } else { None };
        let clear = b["photo"] == "" || !consent;
        let old = if id == 0 { None } else { Some(db::row(c, "SELECT pin, name, department, COALESCE(title, '') AS title, card, starts, ends, active, consent, shift FROM people WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?) };
        if db::number(c, "SELECT count(*) FROM people WHERE pin = ?1 AND id <> ?2", params![pin, id])? > 0 { return fail(409, "pin-taken") }
        if !card.is_empty() && db::number(c, "SELECT count(*) FROM people WHERE card = ?1 AND id <> ?2", params![card, id])? > 0 { return fail(409, "card-taken") }
        if self.blocked(c, card)? { return fail(409, "card-blocked") }

        let active = b["active"] != false;
        let title: String = match b["title"].as_str() { Some(v) => push::safe(v).chars().take(60).collect(), None => old.as_ref().map_or(String::new(), |o| t(o, "title").into()) };
        let dep = self.department(c, t(b, "department"), known)?;
        // Which fields are new: for the log, and to leave alone what is as it was.
        let mut news: Vec<&str> = vec![];
        if let Some(o) = &old {
            for (k, v) in [("pin", pin), ("name", &name), ("department", &dep), ("title", &title), ("card", card), ("starts", starts), ("ends", ends)] { if t(o, k) != v { news.push(k) } }
            if (o["active"] == 1) != active { news.push("active") }
            if o["consent"].is_null() == consent { news.push("consent") }
        }
        let id = match &old {
            None => {
                let id = c.next("people")?;
                c.execute("INSERT INTO people (id, pin, name, department, title, card, starts, ends, active, since) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)", params![id, pin, &name, dep, title, card, starts, ends, active, &local_time()[..10]])?;
                id
            }
            Some(o) => {
                if t(o, "pin") != pin { self.remove_everywhere(c, t(o, "pin"))? }
                if !news.is_empty() { c.execute("UPDATE people SET pin = ?2, name = ?3, department = ?4, title = ?5, card = ?6, starts = ?7, ends = ?8, active = ?9 WHERE id = ?1", params![id, pin, &name, dep, title, card, starts, ends, active])?; }
                id
            }
        };
        if !b["shift"].is_null() {
            let shift = b["shift"].as_i64().filter(|s| *s > 0);
            if old.as_ref().is_none_or(|o| o["shift"].as_i64() != shift) { c.execute("UPDATE people SET shift = ?2 WHERE id = ?1", params![id, shift])?; if old.is_some() { news.push("shift") } }
        }
        if let Some(p) = password { news.push("password"); c.execute("UPDATE people SET password = ?2 WHERE id = ?1", params![id, (!p.is_empty()).then(|| self.vault.lock(p.as_bytes()))])?; }
        if consent { c.execute("UPDATE people SET consent = ?2 WHERE id = ?1 AND consent IS NULL", params![id, local_time()])?; } else { c.execute("UPDATE people SET consent = NULL WHERE id = ?1", [id])?; }
        if clear { if c.execute("UPDATE people SET photo = NULL, features = NULL, face_state = '' WHERE id = ?1 AND (photo IS NOT NULL OR features IS NOT NULL)", [id])? > 0 { news.push("photo") } }
        if let Some(j) = &photo { news.push("photo"); c.execute("UPDATE people SET photo = ?2, features = NULL, face_state = '' WHERE id = ?1", params![id, self.vault.lock(j)])?; }
        if let Some(p) = &print { news.push("print"); self.keep_print(c, id, p)?; }
        if b["groups"].is_array() {
            let (mut new, mut was): (Vec<i64>, Vec<i64>) = (ids(&b["groups"]), db::rows(c, "SELECT grp FROM person_groups WHERE person = ?1", [id])?.iter().filter_map(|g| g["grp"].as_i64()).collect());
            new.sort_unstable(); new.dedup(); was.sort_unstable();
            if new != was {
                if old.is_some() { news.push("groups") }
                c.execute("DELETE FROM person_groups WHERE person = ?1", [id])?;
                for g in new { c.execute("INSERT INTO person_groups (person, grp) VALUES (?1, ?2)", params![id, g])?; }
            }
        }
        let changed = old.is_none() || !news.is_empty();
        Ok(((id, if old.is_none() { format!("{pin} (new)") } else if news.is_empty() { pin.to_string() } else { format!("{pin} ({})", news.join(", ")) }), changed))
    }

    /// Many people in one go: all lines that are right, and a report about those that are not.
    /// `text`: a file (CSV, or JSON), or `rows`: the same as a list. `dry`: only the report.
    /// `mode`: "both", "add" or "update". `missing`: "stop" ends access for whoever is not in it.
    pub(crate) fn people_bulk(&self, b: &Value, who: &str) -> Result<Value, Fail> {
        let rows = match b["rows"].as_array() { Some(r) => r.clone(), None => rows_of(b["text"].as_str().unwrap_or(""))? };
        if rows.is_empty() { return fail(400, "file-empty") }
        if rows.len() > MOST { return fail(413, "file-large") }
        let (dry, mode, stop) = (b["dry"] == true, t(b, "mode"), b["missing"] == "stop");
        let report = RefCell::new(Value::Null);
        let r = self.work(|c| {
            let groups: HashMap<String, i64> = db::rows(c, "SELECT id, name FROM access_groups", ())?.iter().map(|g| (t(g, "name").to_lowercase(), g["id"].as_i64().unwrap_or(0))).collect();
            let old: HashMap<String, Value> = db::rows(c, "SELECT id, pin, name, department, card, starts, ends, active, consent, visitor FROM people", ())?.into_iter().map(|p| (t(&p, "pin").to_string(), p)).collect();
            let (mut known, mut seen, mut touched) = (HashSet::new(), HashSet::new(), vec![]);
            let (mut added, mut changed, mut same, mut skipped, mut stopped, mut bad) = (0, 0, 0, 0, 0, vec![]);
            for (i, r) in rows.iter().enumerate() {
                let text = |k: &str| match &r[k] { Value::String(s) => Some(s.trim().to_string()), Value::Number(n) => Some(n.to_string()), _ => None };
                let pin = text("pin").unwrap_or_default();
                let mut refuse = |why: &str| bad.push(json!({ "line": i + 1, "pin": pin, "name": text("name").unwrap_or_default(), "why": why }));
                if !seen.insert(pin.clone()) { refuse("pin-twice"); continue }
                let was = old.get(&pin);
                if was.is_some_and(|p| !p["visitor"].is_null()) { refuse("pin-taken"); continue }
                if (mode == "add" && was.is_some()) || (mode == "update" && was.is_none()) { skipped += 1; continue }
                // What the line does not say stays as it was.
                let mut v = json!({ "pin": pin, "active": was.is_none_or(|p| p["active"] == 1), "consent": was.is_some_and(|p| !p["consent"].is_null()) });
                for k in ["name", "department", "card", "starts", "ends"] { v[k] = json!(text(k).unwrap_or_else(|| was.map_or(String::new(), |p| t(p, k).into()))) }
                for k in ["starts", "ends"] { v[k] = json!(day(t(&v, k))) }
                for k in ["title", "photo", "print"] { if let Some(x) = text(k).filter(|x| k == "title" || !x.is_empty()) { v[k] = json!(x) } }
                if let Some(x) = text("password").filter(|x| !x.is_empty()) { v["password"] = json!(x) }
                for k in ["active", "consent"] { if !r[k].is_null() && r[k] != "" { v[k] = json!(yes(&r[k])) } }
                if r["groups"].is_array() { v["groups"] = r["groups"].clone() } else if let Some(g) = text("groups") {
                    let names: Vec<String> = g.split([';', '|']).map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).collect();
                    if names.iter().any(|n| !groups.contains_key(n)) { refuse("group-unknown"); continue }
                    v["groups"] = json!(names.iter().map(|n| groups[n]).collect::<Vec<_>>());
                }
                match self.person_write(c, was.and_then(|p| p["id"].as_i64()).unwrap_or(0), &v, &mut known) {
                    Ok(((id, _), news)) => { if was.is_none() { added += 1 } else if news { changed += 1 } else { same += 1; continue } touched.push(id) }
                    Err(Fail(s, why)) if s < 500 => refuse(&why),
                    Err(e) => return Err(e),
                }
            }
            if stop {
                for (_, p) in old.iter().filter(|(pin, p)| !seen.contains(*pin) && p["visitor"].is_null() && p["active"] == 1) {
                    let id = p["id"].as_i64().unwrap_or(0);
                    c.execute("UPDATE people SET active = 0 WHERE id = ?1", [id])?;
                    touched.push(id);
                    stopped += 1;
                }
            }
            *report.borrow_mut() = json!({ "total": rows.len(), "added": added, "changed": changed, "same": same, "skipped": skipped, "stopped": stopped, "refused": bad });
            // Nothing of a trial stays: everything is taken back.
            if dry { return fail(500, "dry") }
            self.sync_people(c, &touched)?;
            self.note(c, who, "people-imported", &format!("+{added} ~{changed} -{stopped} !{}", bad.len()))
        });
        match r { Ok(()) => self.changed(), Err(Fail(_, why)) if dry && why == "dry" => {} Err(e) => return Err(e) }
        Ok(report.into_inner())
    }
    /// Brings these people to every terminal; in one go where the terminal can.
    pub(crate) fn sync_people(&self, c: &Db, all: &[i64]) -> Result<(), Fail> {
        for d in db::rows(c, "SELECT sn, kind, fast FROM devices WHERE approved = 1", ())? {
            if all.len() > MANY && d["fast"] == 1 { self.sync_device(c, t(&d, "sn"))?; continue }
            for id in all { self.sync_user_on(c, t(&d, "sn"), t(&d, "kind"), *id)?; }
        }
        Ok(())
    }
    /// `ids`: whom, or everybody; `sns`: where to, or everywhere.
    pub(crate) fn people_send(&self, b: &Value, who: &str) -> Result<Value, Fail> {
        let (some, to) = (ids(&b["ids"]), b["sns"].as_array().cloned().unwrap_or_default());
        let n = self.work(|c| {
            let mut n = 0;
            for d in db::rows(c, "SELECT sn, kind FROM devices WHERE approved = 1", ())?.iter().filter(|d| to.is_empty() || to.contains(&d["sn"])) {
                if some.is_empty() { self.sync_device(c, t(d, "sn"))? } else { for id in &some { self.sync_user_on(c, t(d, "sn"), t(d, "kind"), *id)?; } }
                n += 1;
            }
            self.note(c, who, "people-sent", &format!("{} → {n}", if some.is_empty() { "*".to_string() } else { some.len().to_string() }))?;
            Ok(n)
        })?;
        self.changed();
        Ok(json!({ "devices": n }))
    }

    /// Everybody, or `ids`, as a file: "csv" for spreadsheets, "json" for programs. Faces (photo and
    /// numbers) only in the second, and only when asked for: they are biometric data.
    pub(crate) fn people_export(&self, b: &Value, who: &str) -> Result<Value, Fail> {
        let (json_wanted, faces, some) = (b["format"] == "json", b["faces"] == true, ids(&b["ids"]));
        self.work(|c| {
            let names: HashMap<i64, String> = db::rows(c, "SELECT id, name FROM access_groups", ())?.iter().map(|g| (g["id"].as_i64().unwrap_or(0), t(g, "name").to_string())).collect();
            let mut all = self.people(c)?;
            if !some.is_empty() { all.retain(|p| p["id"].as_i64().is_some_and(|i| some.contains(&i))) }
            let groups = |p: &Value| ids(&p["groups"]).iter().filter_map(|g| names.get(g).cloned()).collect::<Vec<_>>().join(";");
            let day = &local_time()[..10];
            let (name, text) = if json_wanted {
                let mut out = vec![];
                for p in &all {
                    let mut v = json!({ "groups": groups(p), "active": p["active"] == 1, "consent": !p["consent"].is_null() });
                    for k in ["pin", "name", "department", "title", "card", "starts", "ends"] { v[k] = p[k].clone() }
                    if faces && p["face"] == 1 {
                        let id = p["id"].as_i64().unwrap_or(0);
                        if let Some((_, j)) = self.photo(c, id)? { v["photo"] = json!(j) }
                        if let Some(f) = self.print(c, id)? { v["print"] = json!(push::print_text(&f)) }
                    }
                    out.push(v);
                }
                (format!("people-{day}.json"), json!({ "people": out }).to_string())
            } else {
                let mut s = String::from("\u{feff}pin,name,department,title,card,groups,starts,ends,active\r\n");
                for p in &all {
                    let g = groups(p);
                    s += &[t(p, "pin"), t(p, "name"), t(p, "department"), t(p, "title"), t(p, "card"), &g, t(p, "starts"), t(p, "ends"), if p["active"] == 1 { "1" } else { "0" }].map(cell).join(",");
                    s += "\r\n";
                }
                (format!("people-{day}.csv"), s)
            };
            self.note(c, who, "people-exported", &format!("{} {}{}", all.len(), if json_wanted { "JSON" } else { "CSV" }, if faces { " + faces" } else { "" }))?;
            Ok(json!({ "name": name, "text": text, "count": all.len() }))
        })
    }
    /// Many people into one department at once.
    pub(crate) fn people_move(&self, b: &Value, who: &str) -> Result<Value, Fail> {
        let some = ids(&b["ids"]);
        self.work(|c| {
            let dep = self.department(c, t(b, "department"), &mut HashSet::new())?;
            for id in &some { c.execute("UPDATE people SET department = ?2 WHERE id = ?1", params![*id, &dep])?; }
            self.note(c, who, "people-moved", &format!("{} → {}", some.len(), if dep.is_empty() { "-" } else { &dep }))
        })?;
        self.changed();
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files_of_every_kind() {
        let r = rows_of("\u{feff}사번;이름;부서1;부서2;종료일\r\n7;\"김 \"\"하늘\"\"\";본사;연구소;2026. 1. 5.\r\n\r\n").unwrap();
        assert_eq!(r, [json!({ "pin": "7", "name": "김 \"하늘\"", "department": "본사/연구소", "ends": "2026. 1. 5." })]);
        assert_eq!(day("2026. 1. 5."), "2026-01-05");
        assert_eq!(rows_of("name\nA").unwrap_err().1, "file-columns");
        assert_eq!(rows_of(r#"{"people":[{"pin":"1"}]}"#).unwrap()[0]["pin"], "1");
        assert_eq!((cell("=1+1"), cell("a,b")), ("'=1+1".into(), "\"a,b\"".into()));
    }
}
