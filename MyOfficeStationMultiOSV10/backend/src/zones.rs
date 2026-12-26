//! What reaches across doors and terminals: areas with entry and exit (who is inside, nobody twice),
//! doors of which only one may be open, fire alarms with their list of people, and lifts.
//! Terminals ask before they open (`judge`); what happened is kept up to date in `passed`.
use crate::db::{self, Db};
use crate::{fail, local_time, now, params, push, Fail, Station};
use push::own;
use serde_json::{json, Value};

/// How long a permission waits for the event that it becomes.
const PENDING: i64 = 5000;
const KINDS: [&str; 4] = ["area", "interlock", "fire", "lift"];

fn t<'a>(b: &'a Value, k: &str) -> &'a str { b[k].as_str().unwrap_or("").trim() }
fn has(v: &Value, id: i64) -> bool { v.as_array().is_some_and(|a| a.iter().any(|x| x.as_i64() == Some(id))) }
fn list(v: &Value) -> Vec<i64> { let mut a: Vec<i64> = v.as_array().into_iter().flatten().filter_map(Value::as_i64).collect(); a.sort_unstable(); a.dedup(); a }

/// All zones, or those of one kind, with their settings taken apart.
pub(crate) fn zones(c: &Db, kind: &str) -> Result<Vec<Value>, Fail> {
    let mut all = db::rows(c, "SELECT id, name, kind, config, state, since FROM zones WHERE (?1 = '' OR kind = ?1) ORDER BY kind, name, id", [kind])?;
    for z in &mut all { z["config"] = serde_json::from_str(t(z, "config")).unwrap_or_default() }
    Ok(all)
}

/// One event that no terminal sent.
pub(crate) struct Own<'a> { pub code: i64, pub device: &'a str, pub door: &'a str, pub pin: &'a str, pub name: &'a str, pub note: &'a str }

impl Station {
    pub(crate) fn own_event(&self, c: &Db, e: &Own) -> Result<(), Fail> {
        let id = c.next("events")?;
        let note: String = e.note.chars().take(200).collect();
        c.execute("INSERT INTO events (id, at, sn, device, door, pin, name, event, class, method, direction, idx, note) VALUES (?1, ?2, '', ?3, ?4, ?5, ?6, ?7, ?8, '', 0, ?9, ?10)", params![id, local_time(), e.device, e.door, e.pin, e.name, e.code, push::class(e.code), format!("own-{id}"), note])?;
        Ok(())
    }

    // ───────────── the question a terminal asks before it opens

    /// May this person pass here now? 0, or the number of the event that a refusal becomes. The
    /// terminal has looked at times and groups already; here is what it cannot know.
    pub(crate) fn judge(&self, c: &Db, sn: &str, number: i64, pin: &str, floor: i64) -> Result<i64, Fail> {
        let Some(door) = db::row(c, "SELECT id, held FROM doors WHERE sn = ?1 AND number = ?2", params![sn, number])? else { return Ok(0) };
        let id = door["id"].as_i64().unwrap_or(0);
        // Whoever leaves in a fire is not stopped by anything.
        if door["held"] == 1 { return Ok(0) }
        if self.another_open(c, id)? { return Ok(25) }
        if !pin.is_empty() {
            let busy = self.pending.lock().unwrap_or_else(|e| e.into_inner()).get(pin).is_some_and(|x| now() - x < PENDING);
            for z in zones(c, "area")? {
                let (entry, exit, rule) = (has(&z["config"]["in"], id), has(&z["config"]["out"], id), t(&z["config"], "rule"));
                if !entry && !exit { continue }
                if busy && rule == "hard" { return Ok(20) }
                let inside = self.inside(c, &z, pin)?;
                if rule == "hard" && ((entry && inside == Some(true)) || (exit && !entry && inside == Some(false))) { return Ok(24) }
                let most = z["config"]["most"].as_i64().unwrap_or(0);
                if entry && !exit && most > 0 && inside != Some(true) && db::number(c, "SELECT count(*) FROM presence WHERE zone = ?1 AND inside = 1", [z["id"].as_i64()])? >= most { return Ok(own::FULL) }
            }
        }
        if floor > 0 {
            let Some(lift) = zones(c, "lift")?.into_iter().find(|z| z["config"]["door"] == id) else { return Ok(23) };
            let may = db::rows(c, "SELECT s.days FROM group_floors f JOIN person_groups g ON g.grp = f.grp JOIN people p ON p.id = g.person JOIN schedules s ON s.id = f.schedule WHERE p.pin = ?1 AND f.lift = ?2 AND f.floor = ?3", params![pin, lift["id"].as_i64(), floor])?;
            if may.is_empty() { return Ok(23) }
            if !may.iter().any(|s| open_now(t(s, "days"))) { return Ok(22) }
        }
        Ok(0)
    }
    /// After a yes: until the event arrives nobody else gets another one.
    pub(crate) fn promise(&self, door: i64, pin: &str) {
        let n = now();
        let mut p = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        p.retain(|_, at| n - *at < PENDING);
        p.insert(pin.into(), n);
        drop(p);
        let mut o = self.opening.lock().unwrap_or_else(|e| e.into_inner());
        o.retain(|_, at| n - *at < 2500);
        o.insert(door, n);
    }
    /// Another door of the same interlock is open, or about to be.
    pub(crate) fn another_open(&self, c: &Db, door: i64) -> Result<bool, Fail> {
        for z in zones(c, "interlock")?.into_iter().filter(|z| has(&z["config"]["doors"], door)) {
            for other in list(&z["config"]["doors"]).into_iter().filter(|d| *d != door) {
                let soon = self.opening.lock().unwrap_or_else(|e| e.into_inner()).get(&other).is_some_and(|x| now() - x < 2500);
                if soon || db::number(c, "SELECT count(*) FROM doors WHERE id = ?1 AND sensor = 2", [other])? > 0 { return Ok(true) }
            }
        }
        Ok(false)
    }
    /// Nobody knows at first, nor after the time the area was given to forget.
    fn inside(&self, c: &Db, z: &Value, pin: &str) -> Result<Option<bool>, Fail> {
        let Some(p) = db::row(c, "SELECT inside, at FROM presence WHERE zone = ?1 AND pin = ?2", params![z["id"].as_i64(), pin])? else { return Ok(None) };
        let forget = z["config"]["reset"].as_i64().unwrap_or(0);
        if forget > 0 && t(&p, "at") < before(forget).as_str() { return Ok(None) }
        Ok(Some(p["inside"] == 1))
    }

    /// Somebody went through a door: areas, lists of people in an alarm.
    pub(crate) fn passed(&self, c: &Db, door: &Value, pin: &str, name: &str, at: &str) -> Result<(), Fail> {
        let id = door["id"].as_i64().unwrap_or(0);
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(pin);
        for z in zones(c, "area")? {
            let (entry, exit) = (has(&z["config"]["in"], id), has(&z["config"]["out"], id));
            if !entry && !exit { continue }
            let was = self.inside(c, &z, pin)?;
            // One door for both ways: each time the other way.
            let goes_in = if entry && exit { was != Some(true) } else { entry };
            if entry != exit && t(&z["config"], "rule") == "soft" && was == Some(goes_in) {
                self.own_event(c, &Own { code: own::TWICE, device: t(&z, "name"), door: t(door, "name"), pin, name, note: "" })?;
            }
            self.put(c, z["id"].as_i64().unwrap_or(0), pin, goes_in, at, t(door, "name"))?;
        }
        for z in zones(c, "fire")?.into_iter().filter(|z| t(z, "state") != "" && has(&z["config"]["points"], id)) {
            c.execute("UPDATE muster SET safe = ?3, marked = ?4 WHERE zone = ?1 AND pin = ?2 AND safe = ''", params![z["id"].as_i64(), pin, at, t(door, "name")])?;
        }
        Ok(())
    }
    /// What a terminal reports late does not undo what is known since.
    fn put(&self, c: &Db, zone: i64, pin: &str, inside: bool, at: &str, door: &str) -> Result<(), Fail> {
        if db::number(c, "SELECT count(*) FROM presence WHERE zone = ?1 AND pin = ?2 AND at > ?3", params![zone, pin, at])? > 0 { return Ok(()) }
        c.execute("DELETE FROM presence WHERE zone = ?1 AND pin = ?2", params![zone, pin])?;
        c.execute("INSERT INTO presence (zone, pin, inside, at, door) VALUES (?1, ?2, ?3, ?4, ?5)", params![zone, pin, inside, at, door])?;
        Ok(())
    }

    // ───────────── fire

    /// The alarm begins or ends. Its doors stay open meanwhile, except in a drill. Answers the
    /// doors that did not hear it, as their terminals are away: somebody has to go there.
    pub(crate) fn fire(&self, c: &Db, z: &Value, on: bool, drill: bool, who: &str) -> Result<Vec<String>, Fail> {
        let id = z["id"].as_i64().unwrap_or(0);
        let (was, state) = (t(z, "state"), if !on { "" } else if drill { "drill" } else { "fire" });
        if was == state { return Ok(vec![]) }
        c.execute("UPDATE zones SET state = ?2, since = ?3 WHERE id = ?1", params![id, state, local_time()])?;
        let mut away = vec![];
        for d in list(&z["config"]["doors"]) {
            // Another alarm may still need this door.
            let hold = zones(c, "fire")?.iter().any(|x| t(x, "state") == "fire" && has(&x["config"]["doors"], d));
            let Some(o) = db::row(c, "SELECT o.sn, o.number, o.name, o.held, d.kind, d.seen FROM doors o JOIN devices d ON d.sn = o.sn WHERE o.id = ?1", [d])? else { continue };
            if (o["held"] == 1) == hold { continue }
            c.execute("UPDATE doors SET held = ?2 WHERE id = ?1", params![d, hold])?;
            let n = o["number"].as_i64().unwrap_or(1);
            let topic = format!("held:{n}");
            c.execute("DELETE FROM commands WHERE sn = ?1 AND topic = ?2 AND state = 'queued'", params![t(&o, "sn"), &topic])?;
            if t(&o, "kind") == "acc" { self.queue(c, t(&o, "sn"), &topic, &push::hold_open(n as u32, hold))? }
            if hold && (t(&o, "kind") != "acc" || now() - o["seen"].as_i64().unwrap_or(0) > 15_000) { away.push(t(&o, "name").to_string()) }
        }
        if on && was.is_empty() {
            c.execute("DELETE FROM muster WHERE zone = ?1", [id])?;
            let areas = list(&z["config"]["areas"]);
            let mut known = std::collections::HashSet::new();
            for a in zones(c, "area")?.into_iter().filter(|a| areas.is_empty() || areas.contains(&a["id"].as_i64().unwrap_or(0))) {
                for p in db::rows(c, "SELECT p.pin, p.door, u.name FROM presence p LEFT JOIN people u ON u.pin = p.pin WHERE p.zone = ?1 AND p.inside = 1 ORDER BY p.at", [a["id"].as_i64()])? {
                    if !known.insert(t(&p, "pin").to_string()) { continue }
                    c.execute("INSERT INTO muster (id, zone, pin, name, place, safe, marked) VALUES (?1, ?2, ?3, ?4, ?5, '', '')", params![c.next("muster")?, id, t(&p, "pin"), t(&p, "name"), format!("{} · {}", t(&a, "name"), t(&p, "door"))])?;
                }
            }
        }
        let code = match (on, drill || was == "drill") { (true, false) => own::FIRE, (true, true) => own::DRILL, (false, false) => own::FIRE_OVER, (false, true) => own::DRILL_OVER };
        self.own_event(c, &Own { code, device: t(z, "name"), door: "", pin: "", name: "", note: who })?;
        self.note(c, who, if on { "fire-on" } else { "fire-off" }, t(z, "name"))?;
        Ok(away)
    }
    /// An input of a terminal changed: a fire panel's contact may hang there.
    pub(crate) fn input(&self, c: &Db, sn: &str, number: i64) -> Result<(), Fail> {
        for z in zones(c, "fire")?.into_iter().filter(|z| t(z, "state") != "fire" && z["config"]["inputs"].as_array().is_some_and(|a| a.iter().any(|i| i["sn"] == sn && i["number"] == number))) {
            self.fire(c, &z, true, false, sn)?;
        }
        Ok(())
    }
    /// At a lift's door: what the floor is called.
    pub(crate) fn floor_name(&self, c: &Db, door: &Value, floor: &str) -> Result<String, Fail> {
        let Some(n) = floor.parse::<i64>().ok().filter(|n| *n > 0) else { return Ok(String::new()) };
        let lift = zones(c, "lift")?.into_iter().find(|z| z["config"]["door"] == door["id"]);
        Ok(lift.and_then(|z| z["config"]["floors"].as_array()?.iter().find(|f| f["number"] == n).map(|f| t(f, "name").to_string())).unwrap_or_else(|| n.to_string()))
    }
    /// What a terminal that connects anew must hear again.
    pub(crate) fn remind(&self, c: &Db, sn: &str) -> Result<(), Fail> {
        for d in db::rows(c, "SELECT number FROM doors WHERE sn = ?1 AND held = 1", [sn])? {
            let n = d["number"].as_i64().unwrap_or(1);
            let topic = format!("held:{n}");
            c.execute("DELETE FROM commands WHERE sn = ?1 AND topic = ?2 AND state = 'queued'", params![sn, &topic])?;
            self.queue(c, sn, &topic, &push::hold_open(n as u32, true))?;
        }
        Ok(())
    }
    /// Terminals ask the server at every entry only where something needs it.
    pub(crate) fn must_ask(&self, c: &Db) -> Result<bool, Fail> { Ok(db::number(c, "SELECT count(*) FROM zones WHERE kind <> 'fire'", ())? > 0) }

    // ───────────── for the front ends

    pub(crate) fn zone_list(&self, c: &Db) -> Result<Vec<Value>, Fail> {
        let mut all = zones(c, "")?;
        for z in &mut all {
            let id = z["id"].as_i64();
            if t(z, "kind") == "area" {
                let least = z["config"]["reset"].as_i64().filter(|m| *m > 0).map(before).unwrap_or_default();
                z["people"] = json!(db::rows(c, "SELECT p.pin, u.name, u.visitor, p.at, p.door FROM presence p LEFT JOIN people u ON u.pin = p.pin WHERE p.zone = ?1 AND p.inside = 1 AND p.at >= ?2 ORDER BY p.at DESC", params![id, least])?);
            }
            if t(z, "kind") == "fire" { z["people"] = json!(db::rows(c, "SELECT id, pin, name, place, safe, marked FROM muster WHERE zone = ?1 ORDER BY safe, name, id", [id])?) }
        }
        Ok(all)
    }
    pub(crate) fn zone_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let (name, kind, g) = (push::safe(t(b, "name")).chars().take(80).collect::<String>(), t(b, "kind"), &b["config"]);
        if name.is_empty() { return fail(400, "name-missing") }
        if !KINDS.contains(&kind) { return fail(400, "zone-kind") }
        let n = |k: &str, most: i64| g[k].as_i64().unwrap_or(0).clamp(0, most);
        let config = match kind {
            "area" => {
                let (entry, exit) = (list(&g["in"]), list(&g["out"]));
                if entry.is_empty() { return fail(400, "zone-doors") }
                let rule = ["soft", "hard"].into_iter().find(|r| g["rule"] == *r).unwrap_or("none");
                // Without a way out nobody could come back.
                if rule == "hard" && exit.is_empty() && n("reset", 100_000) == 0 { return fail(400, "zone-exit") }
                json!({ "in": entry, "out": exit, "rule": rule, "reset": n("reset", 100_000), "most": n("most", 100_000) })
            }
            "interlock" => { let d = list(&g["doors"]); if d.len() < 2 { return fail(400, "zone-two-doors") } json!({ "doors": d }) }
            "fire" => {
                let inputs: Vec<Value> = g["inputs"].as_array().into_iter().flatten().filter(|i| push::serial_ok(t(i, "sn"))).map(|i| json!({ "sn": t(i, "sn"), "number": i["number"].as_i64().unwrap_or(1).clamp(1, 64) })).collect();
                json!({ "doors": list(&g["doors"]), "points": list(&g["points"]), "areas": list(&g["areas"]), "inputs": inputs })
            }
            _ => {
                let floors: Vec<Value> = g["floors"].as_array().into_iter().flatten().take(128).enumerate().map(|(i, f)| json!({ "number": f["number"].as_i64().unwrap_or(i as i64 + 1), "name": push::safe(t(f, "name")).chars().take(40).collect::<String>() })).filter(|f| f["name"] != "").collect();
                let numbers: std::collections::HashSet<i64> = floors.iter().filter_map(|f| f["number"].as_i64()).filter(|n| (1..=128).contains(n)).collect();
                if g["door"].as_i64().unwrap_or(0) == 0 || floors.is_empty() || numbers.len() != floors.len() { return fail(400, "zone-floors") }
                json!({ "door": g["door"], "floors": floors })
            }
        };
        let r = self.work(|c| {
            let id = if id == 0 {
                let id = c.next("zones")?;
                c.execute("INSERT INTO zones (id, name, kind, config, state, since) VALUES (?1, ?2, ?3, ?4, '', '')", params![id, &name, kind, config.to_string()])?;
                id
            } else {
                let old = db::row(c, "SELECT kind, state FROM zones WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
                // The doors of a running alarm are not swapped under it.
                if t(&old, "kind") != kind || t(&old, "state") != "" { return fail(409, "in-use") }
                c.execute("UPDATE zones SET name = ?2, config = ?3 WHERE id = ?1", params![id, &name, config.to_string()])?;
                // Whoever may go to a floor that is gone keeps nothing of it for the next one with its number.
                for f in db::rows(c, "SELECT DISTINCT floor FROM group_floors WHERE lift = ?1", [id])? { if !config["floors"].as_array().into_iter().flatten().any(|x| x["number"] == f["floor"]) { c.execute("DELETE FROM group_floors WHERE lift = ?1 AND floor = ?2", params![id, f["floor"].as_i64()])?; } }
                id
            };
            self.tell_to_ask(c)?;
            self.note(c, who, "zone-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
    fn tell_to_ask(&self, c: &Db) -> Result<(), Fail> {
        let on = self.must_ask(c)?;
        if (db::setting(c, "askFirst")? == "1") == on { return Ok(()) }
        crate::set(c, "askFirst", if on { "1" } else { "0" })?;
        for d in db::rows(c, "SELECT sn FROM devices WHERE approved = 1 AND kind = 'acc'", ())? { self.queue(c, t(&d, "sn"), "options", &push::ask_first(on))? }
        Ok(())
    }
    pub(crate) fn zone_delete(&self, c: &Db, id: i64, who: &str) -> Result<(), Fail> {
        let z = db::row(c, "SELECT name, state FROM zones WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        if t(&z, "state") != "" { return fail(409, "in-use") }
        for sql in ["DELETE FROM presence WHERE zone = ?1", "DELETE FROM muster WHERE zone = ?1", "DELETE FROM group_floors WHERE lift = ?1", "DELETE FROM zones WHERE id = ?1"] { c.execute(sql, [id])?; }
        self.tell_to_ask(c)?;
        self.note(c, who, "zone-deleted", t(&z, "name"))
    }
    /// The area forgets where somebody is, or everybody; the next time they may go either way.
    pub(crate) fn forgive(&self, c: &Db, id: i64, pin: &str, who: &str) -> Result<(), Fail> {
        c.execute("DELETE FROM presence WHERE zone = ?1 AND (?2 = '' OR pin = ?2)", params![id, pin])?;
        self.note(c, who, "presence-forgiven", if pin.is_empty() { "*" } else { pin })
    }
    pub(crate) fn mark_safe(&self, c: &Db, id: i64, safe: bool, who: &str) -> Result<(), Fail> {
        let (at, by) = if safe { (local_time(), who) } else { (String::new(), "") };
        if c.execute("UPDATE muster SET safe = ?2, marked = ?3 WHERE id = ?1", params![id, at, by])? == 0 { return fail(404, "missing") }
        Ok(())
    }
    /// Somebody is gone from the records: also from the areas.
    pub(crate) fn forget_person(&self, c: &Db, pin: &str) -> Result<(), Fail> {
        for table in ["presence", "leaves", "stamps"] { c.execute(&format!("DELETE FROM {table} WHERE pin = ?1"), [pin])?; }
        Ok(())
    }
}

fn before(minutes: i64) -> String { (chrono::Local::now() - chrono::Duration::minutes(minutes)).format("%Y-%m-%d %H:%M:%S").to_string() }
/// A schedule allows this moment.
fn open_now(days: &str) -> bool {
    let n = chrono::Local::now();
    let days: Vec<Vec<(String, String)>> = serde_json::from_str(days).unwrap_or_default();
    let time = n.format("%H:%M").to_string();
    days.get(chrono::Datelike::weekday(&n).num_days_from_sunday() as usize).is_some_and(|d| d.iter().any(|(a, z)| *a <= time && time <= *z))
}
