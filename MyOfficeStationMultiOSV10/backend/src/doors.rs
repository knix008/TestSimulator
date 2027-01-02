//! How doors stand by themselves and what they ask for: open or locked by schedule, locked by an
//! operator, guarded while nobody should be there; several ways of showing who one is, or two people.
//! A locked door is refused by the server, whom the terminals ask: whoever is inside still gets out by
//! the exit button, and a fire alarm comes before everything.
use crate::db::{self, Db};
use crate::zones::{has, list, open_now, span_now, t, zones, Own};
use crate::{fail, local_time, now, params, push, Fail, Station};
use push::own;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::Mutex;

/// For the second way, or the second person.
const PATIENCE: i64 = 20_000;
const WAYS: [&str; 6] = ["face", "card", "password", "finger", "palm", "qr"];

/// Who has begun to show who they are, and where.
#[derive(Default)]
pub(crate) struct Waiting {
    ways: Mutex<HashMap<(i64, String), (BTreeSet<String>, i64)>>,
    first: Mutex<HashMap<i64, (String, i64)>>,
    /// Came in with the second one: by door.
    with: Mutex<HashMap<i64, (String, i64)>>,
}
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
fn rule_of(door: &Value) -> Value { serde_json::from_str(t(door, "terms")).unwrap_or_default() }
fn days(c: &Db, schedule: &Value) -> Result<String, Fail> { Ok(db::row(c, "SELECT days FROM schedules WHERE id = ?1", [schedule.as_i64().unwrap_or(0)])?.map_or(String::new(), |s| t(&s, "days").into())) }
fn member(c: &Db, pin: &str, groups: &[i64]) -> Result<bool, Fail> {
    Ok(db::rows(c, "SELECT g.grp FROM person_groups g JOIN people p ON p.id = g.person WHERE p.pin = ?1", [pin])?.iter().any(|g| g["grp"].as_i64().is_some_and(|g| groups.contains(&g))))
}

impl Station {
    /// The rule of a door as it is kept; empty when it asks for nothing.
    pub(crate) fn door_rule(&self, c: &Db, r: &Value) -> Result<String, Fail> {
        let id = |k: &str| r[k].as_i64().unwrap_or(0);
        for s in [id("open"), id("lock")] { if s != 0 && db::number(c, "SELECT count(*) FROM schedules WHERE id = ?1", [s])? == 0 { return fail(404, "missing") } }
        if id("open") != 0 && id("open") == id("lock") { return fail(400, "open-and-locked") }
        let ways: Vec<&str> = WAYS.into_iter().filter(|w| r["ways"].as_array().is_some_and(|a| a.iter().any(|x| x == w))).collect();
        if id("open") == 0 && id("lock") == 0 && ways.is_empty() && r["two"] != true { return Ok(String::new()) }
        Ok(json!({ "open": id("open"), "first": id("open") != 0 && r["first"] == true, "lock": id("lock"), "ways": ways, "two": r["two"] == true, "second": if r["two"] == true { id("second") } else { 0 } }).to_string())
    }
    /// Brings a door to how it should stand now. Answers its name when it should open and its terminal
    /// did not hear it.
    pub(crate) fn stand(&self, c: &Db, id: i64) -> Result<Option<String>, Fail> {
        let Some(o) = db::row(c, "SELECT o.sn, o.number, o.name, o.held, o.locked, COALESCE(o.forced, '') AS forced, o.terms, o.mode, o.opened, d.kind, d.seen, d.name AS device FROM doors o JOIN devices d ON d.sn = o.sn WHERE o.id = ?1", [id])? else { return Ok(None) };
        let r = rule_of(&o);
        let opened = || -> Result<bool, Fail> {
            let Some(since) = span_now(&days(c, &r["open"])?) else { return Ok(false) };
            Ok(r["first"] != true || t(&o, "opened") >= format!("{} {since}", &local_time()[..10]).as_str())
        };
        let at = local_time();
        let (begins, over) = t(&o, "forced").split_once('|').unwrap_or(("", ""));
        if !over.is_empty() && over <= at.as_str() { c.execute("UPDATE doors SET forced = '' WHERE id = ?1", [id])?; }
        let forced = !over.is_empty() && begins <= at.as_str() && at.as_str() < over;
        let mode = if zones(c, "fire")?.iter().any(|x| t(x, "state") == "fire" && has(&x["config"]["doors"], id)) { "fire" }
            // Of what was done by hand the last counts; both come before the clock.
            else if o["locked"] == 1 { "lock" } else if forced { "force" }
            else if open_now(&days(c, &r["lock"])?) { "lock" }
            else if opened()? { "open" } else { "" };
        let was = t(&o, "mode");
        let hold = ["fire", "open", "force"].contains(&mode);
        // A guard is not to take it for somebody breaking in.
        if mode == "force" && was != "force" { self.promise(id, "") }
        if was == mode && (o["held"] == 1) == hold { return Ok(None) }
        c.execute("UPDATE doors SET mode = ?2, held = ?3 WHERE id = ?1", params![id, mode, hold])?;
        if (was == "lock") != (mode == "lock") {
            self.own_event(c, &Own { code: if mode == "lock" { own::LOCK_ON } else { own::LOCK_OFF }, device: t(&o, "device"), door: t(&o, "name"), pin: "", name: "", note: "" })?;
        }
        if (o["held"] == 1) == hold { return Ok(None) }
        let (n, sn) = (o["number"].as_i64().unwrap_or(1), t(&o, "sn"));
        let topic = format!("held:{n}");
        c.execute("DELETE FROM commands WHERE sn = ?1 AND topic = ?2 AND state = 'queued'", params![sn, &topic])?;
        if t(&o, "kind") == "acc" { self.queue(c, sn, &topic, &push::hold_open(n as u32, hold))? }
        Ok((hold && (t(&o, "kind") != "acc" || now() - o["seen"].as_i64().unwrap_or(0) > 15_000)).then(|| t(&o, "name").to_string()))
    }
    /// Locks these doors, or all of them, or lets them go again.
    pub(crate) fn lock_doors(&self, c: &Db, only: &[i64], on: bool, who: &str) -> Result<(), Fail> {
        let mut names = vec![];
        for d in db::rows(c, "SELECT o.id, o.name, o.locked FROM doors o JOIN devices d ON d.sn = o.sn WHERE d.approved = 1 ORDER BY o.id", ())? {
            let id = d["id"].as_i64().unwrap_or(0);
            if !(only.is_empty() || only.contains(&id)) || (d["locked"] == 1) == on { continue }
            c.execute("UPDATE doors SET locked = ?2 WHERE id = ?1", params![id, on])?;
            if on { c.execute("UPDATE doors SET forced = '' WHERE id = ?1", [id])?; }
            self.stand(c, id)?;
            names.push(t(&d, "name").to_string());
        }
        if names.is_empty() { return Ok(()) }
        self.tell_to_ask(c)?;
        self.note(c, who, if on { "doors-locked" } else { "doors-unlocked" }, &names.join(", "))
    }
    /// Keeps doors open whatever the clock says, or ends that: { on, doors, minutes } from now, 0
    /// until it is ended, or { from, until } as "2027-01-31 08:00". Answers the doors whose terminal
    /// is away: they stay as they are, as one that opens an hour later would be a danger.
    pub(crate) fn hold_doors(&self, c: &Db, b: &Value, who: &str) -> Result<Value, Fail> {
        let (on, only) = (b["on"] == true, crate::api::ids(&b["doors"]));
        let moment = |k: &str| -> Result<Option<String>, Fail> {
            let v = t(b, k).replace('T', " ");
            if v.is_empty() { return Ok(None) }
            chrono::NaiveDateTime::parse_from_str(&if v.len() == 16 { format!("{v}:00") } else { v }, "%Y-%m-%d %H:%M:%S").map(|d| Some(d.format("%Y-%m-%d %H:%M:%S").to_string())).map_err(|_| Fail(400, "dates".into()))
        };
        let at = local_time();
        let minutes = b["minutes"].as_i64().unwrap_or(0).clamp(0, 60 * 24 * 31);
        let begins = moment("from")?.unwrap_or_else(|| at.clone());
        let over = moment("until")?.unwrap_or_else(|| if minutes > 0 { (chrono::Local::now() + chrono::Duration::minutes(minutes)).format("%Y-%m-%d %H:%M:%S").to_string() } else { "9999-12-31 00:00:00".into() });
        if on && (over <= begins || over <= at) { return fail(400, "dates") }
        let all: Vec<Value> = db::rows(c, "SELECT o.id, o.name, COALESCE(o.forced, '') AS forced, d.seen FROM doors o JOIN devices d ON d.sn = o.sn WHERE d.approved = 1 ORDER BY o.id", ())?.into_iter().filter(|d| only.is_empty() || d["id"].as_i64().is_some_and(|i| only.contains(&i))).collect();
        if all.is_empty() { return fail(404, "missing") }
        let (mut names, mut away, mut wanted) = (vec![], vec![], vec![]);
        for d in &all {
            if on && begins <= at && now() - d["seen"].as_i64().unwrap_or(0) > 15_000 { away.push(t(d, "name").to_string()); continue }
            if on || !t(d, "forced").is_empty() { wanted.push(d["id"].as_i64().unwrap_or(0)); names.push(t(d, "name").to_string()); }
        }
        if on && wanted.is_empty() { return fail(409, "device-offline") }
        // Everything is looked at before anything changes.
        if on {
            for z in zones(c, "interlock")? { if wanted.iter().filter(|i| has(&z["config"]["doors"], **i)).count() > 1 { return fail(409, "interlock") } }
            if begins <= at { for id in &wanted { if self.another_open(c, *id)? { return fail(409, "interlock") } } }
        }
        for id in &wanted {
            c.execute("UPDATE doors SET forced = ?2 WHERE id = ?1", params![*id, if on { format!("{begins}|{over}") } else { String::new() }])?;
            if on { c.execute("UPDATE doors SET locked = 0 WHERE id = ?1", [*id])?; }
            self.stand(c, *id)?;
        }
        if !names.is_empty() {
            self.tell_to_ask(c)?;
            let span = if !on { String::new() } else { format!(" ({} ~ {})", &begins[..16], if over.starts_with("9999") { "" } else { &over[..16] }) };
            self.note(c, who, if on { "doors-held" } else { "doors-released" }, &format!("{}{span}", names.join(", ")))?;
        }
        Ok(json!({ "doors": names.len(), "away": away }))
    }
    /// Opens a door for a moment, or ends its alarm.
    pub(crate) fn door_command(&self, c: &Db, id: i64, open: bool, who: &str) -> Result<(), Fail> {
        let d = db::row(c, "SELECT o.sn, o.number, o.name, o.seconds, d.kind, d.seen FROM doors o JOIN devices d ON d.sn = o.sn WHERE o.id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
        // A door that opens an hour later, when the terminal is back, would be a danger.
        if now() - d["seen"].as_i64().unwrap_or(0) > 15_000 { return fail(409, "device-offline") }
        if open { if self.another_open(c, id)? { return fail(409, "interlock") } self.promise(id, "") }
        let n = d["number"].as_i64().unwrap_or(1) as u32;
        let cmd = if open { push::open_door(t(&d, "kind"), n, d["seconds"].as_i64().unwrap_or(5) as u32) } else { push::quiet(n) };
        self.queue(c, t(&d, "sn"), "door", &cmd)?;
        self.note(c, who, if open { "door-opened" } else { "alarm-silenced" }, t(&d, "name"))
    }

    // ───────────── several ways, two people

    /// Everything else says yes: is it enough? 0, or what is still missing.
    pub(crate) fn enough(&self, c: &Db, door: &Value, pin: &str, ways: &[&str]) -> Result<i64, Fail> {
        let (id, r, n) = (door["id"].as_i64().unwrap_or(0), rule_of(door), now());
        if pin.is_empty() { return Ok(0) }
        let wanted: Vec<&str> = r["ways"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if !wanted.is_empty() {
            let mut all = lock(&self.waiting.ways);
            all.retain(|_, (_, at)| n - *at < PATIENCE);
            let e = all.entry((id, pin.to_string())).or_insert_with(|| (BTreeSet::new(), n));
            e.0.extend(ways.iter().map(|w| w.to_string()));
            e.1 = n;
            if !wanted.iter().all(|w| e.0.contains(*w)) { return Ok(own::NEXT_WAY) }
            all.remove(&(id, pin.to_string()));
        }
        if r["two"] == true {
            let mut first = lock(&self.waiting.first);
            first.retain(|_, (_, at)| n - *at < PATIENCE);
            let other = first.get(&id).map(|x| x.0.clone()).filter(|p| p != pin);
            let second: Vec<i64> = r["second"].as_i64().filter(|g| *g > 0).into_iter().collect();
            if let Some(other) = other {
                if second.is_empty() || member(c, pin, &second)? || member(c, &other, &second)? {
                    first.remove(&id);
                    lock(&self.waiting.with).insert(id, (other, n));
                    return Ok(0);
                }
            }
            first.insert(id, (pin.into(), n));
            return Ok(own::NEXT_PERSON);
        }
        Ok(0)
    }
    /// What an entry sets off besides the areas: the companion, a door that opens with the first
    /// one of the day, a guard that ends.
    pub(crate) fn entered(&self, c: &Db, door: &Value, device: &str, pin: &str, name: &str, at: &str) -> Result<(), Fail> {
        let id = door["id"].as_i64().unwrap_or(0);
        let with = lock(&self.waiting.with).remove(&id).filter(|(p, n)| p != pin && now() - n < PATIENCE);
        if let Some((other, _)) = with {
            let who = db::row(c, "SELECT name FROM people WHERE pin = ?1", [&other])?.map_or(String::new(), |p| t(&p, "name").into());
            self.own_event(c, &Own { code: 3, device, door: t(door, "name"), pin: &other, name: &who, note: name })?;
            self.passed(c, door, &other, &who, at)?;
        }
        if rule_of(door)["first"] == true && t(door, "opened") < at {
            c.execute("UPDATE doors SET opened = ?2 WHERE id = ?1", params![id, at])?;
            self.stand(c, id)?;
        }
        for z in self.guards(c, id)? { if member(c, pin, &list(&z["config"]["keys"]))? { self.guard(c, &z, false, name)? } }
        Ok(())
    }

    // ───────────── guarded areas

    /// The zones guarding a door now: the time to leave is over.
    fn guards(&self, c: &Db, door: i64) -> Result<Vec<Value>, Fail> { Ok(zones(c, "guard")?.into_iter().filter(|z| has(&z["config"]["doors"], door) && watching(z)).collect()) }
    /// Nobody enters where a guard is on, except who may end it.
    pub(crate) fn guarded(&self, c: &Db, door: i64, pin: &str) -> Result<bool, Fail> {
        for z in self.guards(c, door)? { if pin.is_empty() || !member(c, pin, &list(&z["config"]["keys"]))? { return Ok(true) } }
        Ok(false)
    }
    pub(crate) fn guard(&self, c: &Db, z: &Value, on: bool, who: &str) -> Result<(), Fail> {
        if (t(z, "state") != "") == on { return Ok(()) }
        c.execute("UPDATE zones SET state = ?2, since = ?3 WHERE id = ?1", params![z["id"].as_i64(), if on { "armed" } else { "" }, local_time()])?;
        self.own_event(c, &Own { code: if on { own::GUARD_ON } else { own::GUARD_OFF }, device: t(z, "name"), door: "", pin: "", name: "", note: who })?;
        self.note(c, who, if on { "guard-on" } else { "guard-off" }, t(z, "name"))
    }
    /// Said once: until the guard is ended the zone stays in alarm.
    fn intrusion(&self, c: &Db, z: &Value, door: &str) -> Result<(), Fail> {
        if t(z, "state") != "armed" || !watching(z) { return Ok(()) }
        c.execute("UPDATE zones SET state = 'alarm', since = ?2 WHERE id = ?1", params![z["id"].as_i64(), local_time()])?;
        self.own_event(c, &Own { code: own::INTRUSION, device: t(z, "name"), door, pin: "", name: "", note: "" })?;
        self.changed();
        Ok(())
    }
    /// A door stands open. Nobody was let in there: somebody is where nobody should be.
    pub(crate) fn seen_open(&self, c: &Db, id: i64, name: &str, forced: bool) -> Result<(), Fail> {
        if !forced && lock(&self.opening).get(&id).is_some_and(|at| now() - at < 10_000) { return Ok(()) }
        for z in self.guards(c, id)? { self.intrusion(c, &z, name)? }
        Ok(())
    }
    pub(crate) fn guard_input(&self, c: &Db, sn: &str, number: i64) -> Result<(), Fail> {
        for z in zones(c, "guard")?.into_iter().filter(|z| z["config"]["inputs"].as_array().is_some_and(|a| a.iter().any(|i| i["sn"] == sn && i["number"] == number))) { self.intrusion(c, &z, "")? }
        Ok(())
    }

    // ───────────── what the clock does

    pub(crate) fn doors_tick(&self) {
        let r = self.work(|c| {
            let before = db::number(c, "SELECT max(id) FROM events", ())?;
            let mut moved = false;
            for d in db::rows(c, "SELECT id, mode FROM doors WHERE terms <> '' OR locked = 1 OR mode <> '' OR forced <> ''", ())? {
                let id = d["id"].as_i64().unwrap_or(0);
                self.stand(c, id)?;
                moved |= db::row(c, "SELECT mode FROM doors WHERE id = ?1", [id])?.is_some_and(|n| n["mode"] != d["mode"]);
            }
            for z in zones(c, "guard")?.into_iter().filter(|z| z["config"]["auto"].as_i64().unwrap_or(0) > 0) {
                // Only where the time begins or ends: in between, people decide.
                let key = format!("guard:{}", z["id"]);
                let on = open_now(&days(c, &z["config"]["auto"])?);
                if (db::setting(c, &key)? == "1") == on { continue }
                crate::set(c, &key, if on { "1" } else { "0" })?;
                self.guard(c, &z, on, "-")?;
            }
            Ok(moved || db::number(c, "SELECT max(id) FROM events", ())? != before)
        });
        match r { Ok(true) => self.changed(), Err(Fail(_, e)) => eprintln!("doors: {e}"), _ => {} }
    }

    // ───────────── lost cards

    pub(crate) fn blocked(&self, c: &Db, card: &str) -> Result<bool, Fail> { Ok(!card.is_empty() && db::number(c, "SELECT count(*) FROM blocked WHERE card = ?1", [card])? > 0) }
    /// The card opens nothing any more, and whoever shows it is reported.
    pub(crate) fn block(&self, c: &Db, b: &Value, who: &str) -> Result<(), Fail> {
        let card = t(b, "card");
        if card.is_empty() || card.len() > 20 || !card.bytes().all(|x| x.is_ascii_digit()) { return fail(400, "card") }
        let mut name = String::new();
        for p in db::rows(c, "SELECT id, name FROM people WHERE card = ?1", [card])? {
            name = t(&p, "name").into();
            c.execute("UPDATE people SET card = '' WHERE id = ?1", [p["id"].as_i64()])?;
            self.sync_user(c, p["id"].as_i64().unwrap_or(0))?;
        }
        c.execute("UPDATE visitors SET card = '' WHERE card = ?1", [card])?;
        c.execute("DELETE FROM blocked WHERE card = ?1", [card])?;
        c.execute("INSERT INTO blocked (card, reason, name, at, operator) VALUES (?1, ?2, ?3, ?4, ?5)", params![card, push::safe(t(b, "reason")).chars().take(80).collect::<String>(), &name, local_time(), who])?;
        self.note(c, who, "card-blocked", &format!("{card} {name}"))
    }
    /// A blocked card was shown at a door.
    pub(crate) fn lost_card(&self, c: &Db, card: &str, device: &str, door: &str) -> Result<(), Fail> {
        let Some(l) = db::row(c, "SELECT name, reason FROM blocked WHERE card = ?1", [card])? else { return Ok(()) };
        self.own_event(c, &Own { code: own::LOST_CARD, device, door, pin: "", name: t(&l, "name"), note: &format!("{card} {}", t(&l, "reason")) })
    }
}
/// A guard counts once the time to leave is over.
fn watching(z: &Value) -> bool {
    let ready = (chrono::Local::now() - chrono::Duration::seconds(z["config"]["delay"].as_i64().unwrap_or(0))).format("%Y-%m-%d %H:%M:%S").to_string();
    t(z, "state") != "" && (t(z, "state") == "alarm" || t(z, "since") <= ready.as_str())
}
