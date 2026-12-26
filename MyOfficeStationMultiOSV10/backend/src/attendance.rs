//! Working time: from the entries of a day and the rules of a shift to hours worked, late, early,
//! overtime, night and holiday work. The sums are plain arithmetic (`day`), apart from the database.
use crate::db::{self, Db};
use crate::{fail, local_time, params, push, Fail, Station};
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

const DAY: i64 = 1440;
/// So long before the start somebody may come and it still counts for the shift.
const EARLY: i64 = 240;
pub const LEAVES: [&str; 6] = ["annual", "am", "pm", "sick", "trip", "other"];

fn t<'a>(b: &'a Value, k: &str) -> &'a str { b[k].as_str().unwrap_or("").trim() }
fn minutes(v: &str) -> Option<i64> { let (h, m) = v.split_once(':')?; let (h, m) = (h.parse::<i64>().ok()?, m.parse::<i64>().ok()?); ((0..24).contains(&h) && (0..60).contains(&m) && v.len() == 5).then_some(h * 60 + m) }
fn overlap(a: (i64, i64), b: (i64, i64)) -> i64 { (a.1.min(b.1) - a.0.max(b.0)).max(0) }

/// The rules of a shift. Times are minutes from midnight; an end past midnight is above 1440.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Shift { pub days: [Option<(i64, i64)>; 7], pub breaks: Vec<(i64, i64)>, pub late: i64, pub early: i64, pub overtime: i64, pub night: (i64, i64) }
impl Shift {
    pub fn read(v: &Value) -> Option<Shift> {
        let span = |x: &Value| -> Option<(i64, i64)> { let (a, z) = (minutes(x[0].as_str()?)?, minutes(x[1].as_str()?)?); Some((a, if z <= a { z + DAY } else { z })) };
        let mut s = Shift { late: v["late"].as_i64()?.clamp(0, 240), early: v["early"].as_i64()?.clamp(0, 240), overtime: v["overtime"].as_i64()?.clamp(0, 240), night: span(&v["night"])?, ..Shift::default() };
        let days = v["days"].as_array().filter(|d| d.len() == 7)?;
        for (i, d) in days.iter().enumerate() { if !d.is_null() { s.days[i] = Some(span(d)?) } }
        for b in v["breaks"].as_array()? { s.breaks.push(span(b)?) }
        Some(s)
    }
    fn on(&self, d: NaiveDate) -> Option<(i64, i64)> { self.days[d.weekday().num_days_from_sunday() as usize] }
    /// From when on an entry counts for this day and no longer for the one before.
    fn begins(&self, d: NaiveDate) -> i64 {
        match (self.on(d), self.on(d - Duration::days(1))) { (Some((a, _)), _) => a - EARLY, (None, Some((_, z))) if z > DAY => z - DAY + EARLY, _ => 0 }
    }
    /// Breaks as they fall into a span that may pass midnight.
    fn breaks_in(&self, span: (i64, i64)) -> i64 { self.breaks.iter().flat_map(|b| [*b, (b.0 + DAY, b.1 + DAY)]).map(|b| overlap(span, b)).sum() }
    fn night_in(&self, span: (i64, i64)) -> i64 { [-DAY, 0, DAY].iter().map(|m| overlap(span, (self.night.0 + m, self.night.1 + m))).sum() }
}

/// What one day came to; everything in minutes.
#[derive(Debug, Default, PartialEq, Clone)]
pub struct Day { pub state: &'static str, pub first: Option<i64>, pub last: Option<i64>, pub planned: i64, pub worked: i64, pub late: i64, pub early: i64, pub overtime: i64, pub night: i64, pub holiday: i64 }

/// `stamps`: the entries of this day and the next, as minutes from this day's midnight, in order.
/// `over`: the day is past, so that who did not come will not come.
pub fn day(s: &Shift, date: NaiveDate, stamps: &[i64], holiday: bool, leave: &str, over: bool) -> Day {
    let (from, to) = (s.begins(date), DAY + s.begins(date + Duration::days(1)));
    let mine: Vec<i64> = stamps.iter().copied().filter(|m| (from..to).contains(m)).collect();
    let (first, last) = (mine.first().copied(), mine.last().copied().filter(|l| Some(*l) != mine.first().copied()));
    let mut d = Day { first, last, ..Day::default() };
    let there = first.zip(last);
    let plan = s.on(date).filter(|_| !holiday).map(|(a, z)| match leave { "am" => ((a + z) / 2, z), "pm" => (a, (a + z) / 2), _ => (a, z) });
    if let Some(p) = there { d.worked = p.1 - p.0 - s.breaks_in(p); d.night = s.night_in(p); }
    let away = !leave.is_empty() && leave != "am" && leave != "pm";
    let Some(p) = plan.filter(|_| !away) else {
        d.holiday = d.worked;
        d.state = match (first, last) { (None, _) => if away { "leave" } else if holiday { "holiday" } else { "off" }, (_, None) => if over { "incomplete" } else { "" }, _ => "extra" };
        return d;
    };
    d.planned = p.1 - p.0 - s.breaks_in(p);
    let Some(came) = first else { d.state = if over { "absent" } else { "" }; return d };
    if came > p.0 + s.late { d.late = came - p.0 }
    let Some(went) = last else { d.state = if over { "incomplete" } else if d.late > 0 { "late" } else { "" }; return d };
    if went < p.1 - s.early && over { d.early = p.1 - went }
    if went >= p.1 + s.overtime.max(1) { d.overtime = went - p.1 }
    d.state = if d.late > 0 { "late" } else if d.early > 0 { "early" } else { "ok" };
    d
}

impl Station {
    pub(crate) fn shifts(&self, c: &Db) -> Result<Value, Fail> {
        let mut all = db::rows(c, "SELECT s.id, s.name, s.config, (SELECT count(*) FROM people p WHERE p.shift = s.id) AS people FROM shifts s ORDER BY s.name, s.id", ())?;
        for s in &mut all { s["config"] = serde_json::from_str(t(s, "config")).unwrap_or_default() }
        Ok(json!({ "shifts": all, "usual": db::setting(c, "usualShift")?.parse::<i64>().unwrap_or(0), "holidays": db::rows(c, "SELECT day, name FROM holidays ORDER BY day", ())?,
            "leaves": db::rows(c, "SELECT l.id, l.pin, p.name, l.starts, l.ends, l.kind, l.note FROM leaves l LEFT JOIN people p ON p.pin = l.pin ORDER BY l.starts DESC, l.id DESC LIMIT 300", ())? }))
    }
    pub(crate) fn shift_save(&self, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let name: String = push::safe(t(b, "name")).chars().take(80).collect();
        if name.is_empty() { return fail(400, "name-missing") }
        let g = &b["config"];
        let config = json!({ "days": g["days"], "breaks": g["breaks"], "late": g["late"].as_i64().unwrap_or(0), "early": g["early"].as_i64().unwrap_or(0), "overtime": g["overtime"].as_i64().unwrap_or(0), "night": if g["night"].is_array() { g["night"].clone() } else { json!(["22:00", "06:00"]) } });
        if Shift::read(&config).is_none_or(|s| s.breaks.len() > 5 || s.days.iter().all(Option::is_none)) { return fail(400, "times") }
        let r = self.work(|c| {
            let id = if id == 0 {
                let id = c.next("shifts")?;
                c.execute("INSERT INTO shifts (id, name, config) VALUES (?1, ?2, ?3)", params![id, &name, config.to_string()])?;
                // The first one is everybody's until somebody says otherwise.
                if db::setting(c, "usualShift")?.is_empty() { crate::set(c, "usualShift", &id.to_string())? }
                id
            } else if c.execute("UPDATE shifts SET name = ?2, config = ?3 WHERE id = ?1", params![id, &name, config.to_string()])? == 0 { return fail(404, "missing") } else { id };
            if b["usual"] == true { crate::set(c, "usualShift", &id.to_string())? }
            self.note(c, who, "shift-saved", &name)?;
            Ok(json!({ "id": id }))
        })?;
        self.changed();
        Ok(r)
    }
    pub(crate) fn shift_delete(&self, c: &Db, id: i64, who: &str) -> Result<(), Fail> {
        c.execute("UPDATE people SET shift = NULL WHERE shift = ?1", [id])?;
        if c.execute("DELETE FROM shifts WHERE id = ?1", [id])? == 0 { return fail(404, "missing") }
        if db::setting(c, "usualShift")? == id.to_string() { crate::set(c, "usualShift", "")? }
        self.note(c, who, "shift-deleted", &id.to_string())
    }
    pub(crate) fn holidays_save(&self, c: &Db, b: &Value, who: &str) -> Result<(), Fail> {
        let mut all = BTreeMap::new();
        for h in b["holidays"].as_array().into_iter().flatten().take(500) {
            if NaiveDate::parse_from_str(t(h, "day"), "%Y-%m-%d").is_err() || t(h, "day").len() != 10 { return fail(400, "dates") }
            all.insert(t(h, "day").to_string(), push::safe(t(h, "name")).chars().take(80).collect::<String>());
        }
        c.execute("DELETE FROM holidays", ())?;
        for (d, n) in all { c.execute("INSERT INTO holidays (day, name) VALUES (?1, ?2)", params![d, n])?; }
        self.note(c, who, "holidays-saved", "")
    }
    fn staff(&self, c: &Db, pin: &str) -> Result<(), Fail> { if db::number(c, "SELECT count(*) FROM people WHERE pin = ?1 AND visitor IS NULL", [pin])? == 0 { fail(404, "missing") } else { Ok(()) } }
    pub(crate) fn leave_save(&self, c: &Db, b: &Value, who: &str) -> Result<(), Fail> {
        let (pin, from, to, kind) = (t(b, "pin"), t(b, "starts"), t(b, "ends"), t(b, "kind"));
        let ok = |d: &str| d.len() == 10 && NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok();
        if !ok(from) || !ok(to) || to < from { return fail(400, "dates") }
        if !LEAVES.contains(&kind) { return fail(400, "leave-kind") }
        self.staff(c, pin)?;
        c.execute("INSERT INTO leaves (id, pin, starts, ends, kind, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![c.next("leaves")?, pin, from, to, kind, push::safe(t(b, "note")).chars().take(80).collect::<String>()])?;
        self.note(c, who, "leave-saved", &format!("{pin} {from} ~ {to}"))
    }
    /// An entry somebody forgot, put in by hand: marked as such, with a reason, and in the audit.
    pub(crate) fn stamp_save(&self, c: &Db, b: &Value, who: &str) -> Result<(), Fail> {
        let (pin, at, reason) = (t(b, "pin"), t(b, "at").replace('T', " "), push::safe(t(b, "reason")).chars().take(80).collect::<String>());
        if at.len() != 16 || NaiveDateTime::parse_from_str(&at, "%Y-%m-%d %H:%M").is_err() || at.as_str() > &local_time()[..16] { return fail(400, "dates") }
        if reason.is_empty() { return fail(400, "reason") }
        self.staff(c, pin)?;
        c.execute("INSERT INTO stamps (id, pin, at, reason, operator) VALUES (?1, ?2, ?3, ?4, ?5)", params![c.next("stamps")?, pin, format!("{at}:00"), reason, who])?;
        self.note(c, who, "stamp-added", &format!("{pin} {at}"))
    }

    /// Every person and day from `from` to `to`, and the sums.
    pub(crate) fn attendance(&self, c: &Db, q: &HashMap<String, String>) -> Result<Value, Fail> {
        let day_of = |k: &str| q.get(k).and_then(|v| NaiveDate::parse_from_str(v, "%Y-%m-%d").ok());
        let (Some(from), Some(to)) = (day_of("from"), day_of("to")) else { return fail(400, "dates") };
        if to < from || (to - from).num_days() > 92 { return fail(400, "span") }
        let like = |k: &str| format!("%{}%", q.get(k).map_or("", |v| v.trim()));
        let people = db::rows(c, "SELECT pin, name, department, shift, starts, ends, since FROM people WHERE visitor IS NULL AND active = 1 AND department LIKE ?1 AND (name LIKE ?2 OR pin LIKE ?2) ORDER BY department, name, id", params![like("department"), like("person")])?;
        let mut shifts: HashMap<i64, (String, Shift)> = HashMap::new();
        for s in db::rows(c, "SELECT id, name, config FROM shifts", ())? { if let Some(x) = Shift::read(&serde_json::from_str(t(&s, "config")).unwrap_or_default()) { shifts.insert(s["id"].as_i64().unwrap_or(0), (t(&s, "name").into(), x)); } }
        let usual = db::setting(c, "usualShift")?.parse::<i64>().unwrap_or(0);
        let holidays: HashMap<String, String> = db::rows(c, "SELECT day, name FROM holidays", ())?.iter().map(|h| (t(h, "day").into(), t(h, "name").into())).collect();
        let leaves = db::rows(c, "SELECT pin, starts, ends, kind FROM leaves", ())?;
        let (a, z) = ((from - Duration::days(1)).format("%Y-%m-%d").to_string(), (to + Duration::days(2)).format("%Y-%m-%d").to_string());
        // pin → [(time, by hand)]
        let mut stamps: HashMap<String, Vec<(NaiveDateTime, bool)>> = HashMap::new();
        for (sql, hand) in [("SELECT pin, at FROM events WHERE at >= ?1 AND at < ?2 AND class = 'granted' AND pin <> ''", false), ("SELECT pin, at FROM stamps WHERE at >= ?1 AND at < ?2", true)] {
            for e in db::rows(c, sql, [&a, &z])? { if let Ok(x) = NaiveDateTime::parse_from_str(t(&e, "at"), "%Y-%m-%d %H:%M:%S") { stamps.entry(t(&e, "pin").into()).or_default().push((x, hand)) } }
        }
        stamps.values_mut().for_each(|s| s.sort());
        let today = local_time()[..10].to_string();
        let (mut rows, mut sums) = (vec![], vec![]);
        for p in &people {
            let pin = t(p, "pin");
            let shift = shifts.get(&p["shift"].as_i64().unwrap_or(0)).or_else(|| shifts.get(&usual));
            let mine = stamps.get(pin).map_or(&[][..], Vec::as_slice);
            let mut sum = BTreeMap::<&str, i64>::new();
            for d in from.iter_days().take_while(|d| *d <= to) {
                let key = d.format("%Y-%m-%d").to_string();
                if key > today { break }
                let midnight = d.and_hms_opt(0, 0, 0).unwrap_or_default();
                let near: Vec<(i64, bool)> = mine.iter().map(|(x, h)| ((*x - midnight).num_minutes(), *h)).filter(|m| (-DAY..2 * DAY).contains(&m.0)).collect();
                let leave = leaves.iter().find(|l| t(l, "pin") == pin && t(l, "starts") <= key.as_str() && key.as_str() <= t(l, "ends")).map_or("", |l| t(l, "kind"));
                let holiday = holidays.get(&key);
                let plain = Shift { night: (1320, 1800), ..Shift::default() };
                let mut r = day(shift.map_or(&plain, |s| &s.1), d, &near.iter().map(|m| m.0).collect::<Vec<_>>(), holiday.is_some(), leave, key < today);
                // Nobody is missed after they left, nor before their first day; without one, before they were registered.
                let begin = if t(p, "starts").is_empty() { t(p, "since") } else { t(p, "starts") };
                if r.first.is_none() && leave.is_empty() && (key.as_str() < begin || (!t(p, "ends").is_empty() && key.as_str() > t(p, "ends"))) { continue }
                // Without rules there is nothing to be late for: only what was.
                if shift.is_none() { r.holiday = 0; if r.state == "extra" { r.state = "ok" } if r.state == "off" { continue } }
                let clock = |m: Option<i64>| m.map(|m| format!("{:02}:{:02}{}", m.rem_euclid(DAY) / 60, m.rem_euclid(DAY) % 60, if m >= DAY { "+1" } else { "" }));
                for (k, v) in [("planned", r.planned), ("worked", r.worked), ("late", r.late), ("early", r.early), ("overtime", r.overtime), ("night", r.night), ("holiday", r.holiday), ("days", i64::from(r.first.is_some())), ("lateDays", i64::from(r.late > 0)), ("earlyDays", i64::from(r.early > 0)), ("absentDays", i64::from(r.state == "absent")), ("leaveDays", i64::from(!leave.is_empty()))] { *sum.entry(k).or_default() += v }
                rows.push(json!({ "day": key, "pin": pin, "name": t(p, "name"), "department": t(p, "department"), "state": r.state, "leave": leave, "holidayName": holiday, "first": clock(r.first), "last": clock(r.last), "hand": near.iter().any(|m| m.1 && (Some(m.0) == r.first || Some(m.0) == r.last)),
                    "planned": r.planned, "worked": r.worked, "late": r.late, "early": r.early, "overtime": r.overtime, "night": r.night, "holiday": r.holiday }));
            }
            let mut s = json!(sum);
            s["pin"] = json!(pin); s["name"] = p["name"].clone(); s["department"] = p["department"].clone(); s["shift"] = json!(shift.map(|x| x.0.clone()));
            sums.push(s);
        }
        rows.sort_by(|a, b| t(b, "day").cmp(t(a, "day")));
        Ok(json!({ "days": rows, "people": sums }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn office() -> Shift { Shift::read(&json!({ "days": [null, ["09:00", "18:00"], ["09:00", "18:00"], ["09:00", "18:00"], ["09:00", "18:00"], ["09:00", "18:00"], null], "breaks": [["12:00", "13:00"]], "late": 5, "early": 5, "overtime": 30, "night": ["22:00", "06:00"] })).unwrap() }
    fn on(d: u32) -> NaiveDate { NaiveDate::from_ymd_opt(2026, 12, d).unwrap() } // the 7th is a Monday
    fn at(h: i64, m: i64) -> i64 { h * 60 + m }

    #[test]
    fn an_ordinary_day() {
        let d = day(&office(), on(7), &[at(8, 55), at(12, 5), at(18, 10)], false, "", true);
        assert_eq!((d.state, d.planned, d.worked, d.late, d.early, d.overtime, d.night), ("ok", 480, 495, 0, 0, 0, 0));
    }
    #[test]
    fn late_early_overtime_night() {
        let s = office();
        assert_eq!((day(&s, on(7), &[at(9, 5), at(18, 0)], false, "", true).late, day(&s, on(7), &[at(9, 6), at(18, 0)], false, "", true).late), (0, 6));
        let d = day(&s, on(7), &[at(9, 0), at(17, 0)], false, "", true);
        assert_eq!((d.state, d.early, d.worked), ("early", 60, 420));
        assert_eq!(day(&s, on(7), &[at(9, 0), at(17, 0)], false, "", false).early, 0, "still here, perhaps");
        assert_eq!(day(&s, on(7), &[at(9, 0), at(18, 29)], false, "", true).overtime, 0);
        let d = day(&s, on(7), &[at(9, 0), at(23, 30)], false, "", true);
        assert_eq!((d.overtime, d.night), (330, 90));
    }
    #[test]
    fn who_does_not_come() {
        let s = office();
        assert_eq!((day(&s, on(7), &[], false, "", true).state, day(&s, on(7), &[], false, "", false).state, day(&s, on(6), &[], false, "", true).state), ("absent", "", "off"));
        assert_eq!((day(&s, on(6), &[at(10, 0)], false, "", false).state, day(&s, on(6), &[at(10, 0)], false, "", true).state), ("", "incomplete"));
        assert_eq!((day(&s, on(7), &[], false, "annual", true).state, day(&s, on(7), &[], true, "", true).state, day(&s, on(7), &[at(9, 0)], false, "", true).state), ("leave", "holiday", "incomplete"));
        // The morning off: due at half past one.
        assert_eq!((day(&s, on(7), &[at(13, 30), at(18, 0)], false, "am", true).late, day(&s, on(7), &[at(14, 0), at(18, 0)], false, "am", true).late), (0, 30));
    }
    #[test]
    fn work_on_a_holiday_counts_as_such() {
        let d = day(&office(), on(7), &[at(10, 0), at(15, 0)], true, "", true);
        assert_eq!((d.state, d.holiday, d.overtime, d.planned), ("extra", 240, 0, 0));
    }
    #[test]
    fn a_night_shift_belongs_to_the_day_it_begins() {
        let s = Shift::read(&json!({ "days": [null, ["22:00", "06:00"], ["22:00", "06:00"], null, null, null, null], "breaks": [["02:00", "03:00"]], "late": 0, "early": 0, "overtime": 30, "night": ["22:00", "06:00"] })).unwrap();
        // Monday night, Tuesday night, and a visit on Wednesday noon.
        let all = [at(21, 50), at(30, 5), at(46, 0), at(54, 0), at(60, 0)];
        let shifted = |n: i64| all.iter().map(|m| m - n * DAY).collect::<Vec<_>>();
        let (mon, tue, wed) = (day(&s, on(7), &shifted(0), false, "", true), day(&s, on(8), &shifted(1), false, "", true), day(&s, on(9), &shifted(2), false, "", true));
        assert_eq!((mon.first, mon.last, mon.worked, mon.night, mon.planned), (Some(at(21, 50)), Some(at(30, 5)), 435, 480, 420));
        assert_eq!((tue.first, tue.last, tue.state), (Some(at(22, 0)), Some(at(30, 0)), "ok"));
        assert_eq!((wed.first, wed.last, wed.state), (Some(at(12, 0)), None, "incomplete"));
    }
}
