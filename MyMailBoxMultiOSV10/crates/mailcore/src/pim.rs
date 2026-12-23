//! Calendar, contacts, tasks and notes: changes, reminders, meetings by mail, and keeping
//! CalDAV / CardDAV collections and calendar subscriptions up to date.
use crate::dav;
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::ical::{self, Attendee, Event};
use crate::mime::{Outgoing, Parsed, Person};
use crate::util::now;
use crate::vcard::{self, Contact};
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashMap;

/// The calendar, address book, task list and categories a new program starts with.
pub fn first_run(e: &Engine) -> Result<()> {
    let s = e.store();
    if s.kv("started") == true { return Ok(()); }
    s.put_item("calendar", &json!({ "id": "calendar", "name": "", "color": "#3b82f6", "visible": true, "source": { "kind": "local" } }), false)?;
    s.put_item("book", &json!({ "id": "contacts", "name": "", "source": { "kind": "local" } }), false)?;
    s.put_item("tasklist", &json!({ "id": "tasks", "name": "", "color": "#3b82f6" }), false)?;
    for (i, (name, color)) in [("red", "#e5484d"), ("orange", "#f2994a"), ("yellow", "#eab308"), ("green", "#30a46c"), ("blue", "#3b82f6"), ("purple", "#8e4ec6")].iter().enumerate() {
        s.put_item("category", &json!({ "id": format!("category-{name}"), "name": "", "preset": name, "color": color, "position": i }), false)?;
    }
    s.set_kv("started", &json!(true))
}

pub fn events(e: &Engine) -> Result<Vec<Event>> {
    Ok(e.store().items("event", "")?.into_iter().filter_map(|mut v| { if let Some(p) = v["parent"].as_str().map(String::from) { v["calendarId"] = p.into(); } serde_json::from_value(v).ok() }).collect())
}

fn local() -> chrono_tz::Tz {
    ical::zone(&crate::util::local_zone())
}

/// The occurrences between two moments, of the visible calendars, in order.
pub fn occurrences(e: &Engine, from: i64, to: i64, all: bool) -> Result<Vec<ical::Occurrence>> {
    let hidden: Vec<String> = if all { Vec::new() } else { e.store().items("calendar", "")?.iter().filter(|c| c["visible"] == false).filter_map(|c| c["id"].as_str().map(String::from)).collect() };
    let tz = local();
    let mut out: Vec<_> = events(e)?.iter().filter(|v| !hidden.contains(&v.calendar_id)).flat_map(|v| ical::occurrences(v, from, to, tz)).collect();
    out.sort_by_key(|o| (o.start_ms, -o.end_ms));
    out.truncate(20_000);
    Ok(out)
}

pub fn put_event(e: &Engine, v: &Event) -> Result<String> {
    let mut v = v.clone();
    if v.calendar_id.is_empty() { v.calendar_id = "calendar".into(); }
    if v.uid.is_empty() { v.uid = format!("{}@mymailbox", crate::util::random_id()); }
    if v.tz.is_empty() { v.tz = crate::util::local_zone(); }
    if ical::wall(&v.start).zip(ical::wall(&v.end)).is_none_or(|(a, b)| b < a) { return err("time", format!("{} – {}", v.start, v.end)); }
    let source = e.store().item(&v.calendar_id)?.ok_or_else(|| Error::new("not-found", "calendar"))?["source"]["kind"].as_str().unwrap_or("local").to_string();
    if source == "ics" { return err("read-only", ""); }
    let id = e.store().put_item("event", &serde_json::to_value(&v)?, source == "caldav")?;
    e.changed("calendar");
    Ok(id)
}

fn event(e: &Engine, id: &str) -> Result<Event> {
    let mut v = e.store().item(id)?.ok_or_else(|| Error::new("not-found", "event"))?;
    v["calendarId"] = v["parent"].clone();
    Ok(serde_json::from_value(v)?)
}

fn before(key: &str) -> String {
    // The rule ends just before this occurrence.
    ical::wall(key).map(|t| (t - chrono::Duration::minutes(1)).format("%Y%m%dT%H%M%S").to_string()).unwrap_or_default()
}
fn cut(rule: &str, key: &str) -> String {
    let kept: Vec<&str> = rule.split(';').filter(|p| !p.starts_with("UNTIL=") && !p.starts_with("COUNT=")).collect();
    format!("{};UNTIL={}", kept.join(";"), before(key))
}

/// Saves an event. For a repeated one `scope` says what changes: all, this (occurrence `key`) or
/// following. `invite`: the invited get a mail.
pub fn save_event(e: &Engine, mut v: Event, scope: &str, key: &str, invite: bool, account: i64) -> Result<String> {
    if v.title.trim().is_empty() { v.title = String::new(); }
    let old = if v.id.is_empty() { None } else { event(e, &v.id).ok() };
    if !v.attendees.is_empty() && v.organizer.is_empty() {
        let a = sender(e, account)?;
        v.organizer = a.1.email;
        v.organizer_name = a.1.name;
    }
    let id = match (&old, scope) {
        (Some(o), "this") if !o.rrule.is_empty() => {
            let mut master = o.clone();
            let mut one = v.clone();
            one.rrule.clear();
            one.exdates.clear();
            one.overrides.clear();
            master.overrides.insert(key.into(), Box::new(one));
            master.sequence += 1;
            v = master.clone();
            put_event(e, &master)?
        }
        (Some(o), "following") if !o.rrule.is_empty() && key != o.start => {
            let mut head = o.clone();
            head.rrule = cut(&o.rrule, key);
            head.overrides.retain(|k, _| k.as_str() < key);
            put_event(e, &head)?;
            v.id.clear();
            v.uid.clear();
            v.overrides = o.overrides.iter().filter(|(k, _)| k.as_str() > key && v.start.get(10..) == o.start.get(10..)).map(|(k, x)| (k.clone(), x.clone())).collect();
            put_event(e, &v)?
        }
        (Some(o), _) => {
            v.uid = o.uid.clone();
            v.sequence = o.sequence + 1;
            // The day of the first occurrence stays when a later one was opened and saved for all.
            if !o.rrule.is_empty() && !key.is_empty() {
                if let (Some(k), Some(first), Some(s), Some(end)) = (ical::wall(key), ical::wall(&o.start), ical::wall(&v.start), ical::wall(&v.end)) {
                    let f = if v.all_day { "%Y-%m-%d" } else { "%Y-%m-%dT%H:%M" };
                    v.start = (first + (s - k)).format(f).to_string();
                    v.end = (first + (end - k)).format(f).to_string();
                }
            }
            if o.start == v.start && o.rrule == v.rrule { v.exdates = o.exdates.clone(); v.overrides = o.overrides.clone(); } else { v.exdates.clear(); v.overrides.clear(); }
            put_event(e, &v)?
        }
        _ => put_event(e, &v)?,
    };
    if invite && !v.attendees.is_empty() {
        let saved = event(e, &id)?;
        let to: Vec<Person> = saved.attendees.iter().map(|a| Person { name: a.name.clone(), email: a.email.clone() }).collect();
        let gone: Vec<Person> = old.map(|o| o.attendees).unwrap_or_default().into_iter().filter(|a| !saved.attendees.iter().any(|b| b.email.eq_ignore_ascii_case(&a.email))).map(|a| Person { name: a.name, email: a.email }).collect();
        invitation_mail(e, &saved, "REQUEST", to, account, "")?;
        if !gone.is_empty() { let mut x = saved; x.cancelled = true; invitation_mail(e, &x, "CANCEL", gone, account, "")?; }
    }
    Ok(id)
}

pub fn delete_event(e: &Engine, id: &str, scope: &str, key: &str, tell: bool, account: i64) -> Result<()> {
    let mut v = event(e, id)?;
    if e.store().item(&v.calendar_id)?.is_some_and(|c| c["source"]["kind"] == "ics") { return err("read-only", ""); }
    let mut mail = None;
    if !v.rrule.is_empty() && scope == "this" {
        let mut one = v.clone();
        v.overrides.remove(key);
        v.exdates.push(key.into());
        put_event(e, &v)?;
        if let (Some(a), Some(b), Some(k)) = (ical::wall(&one.start), ical::wall(&one.end), ical::wall(key)) {
            one.start = key.into();
            one.end = (k + (b - a)).format(if one.all_day { "%Y-%m-%d" } else { "%Y-%m-%dT%H:%M" }).to_string();
            one.rrule.clear();
            mail = Some(one);
        }
    } else if !v.rrule.is_empty() && scope == "following" && key != v.start {
        v.rrule = cut(&v.rrule, key);
        v.overrides.retain(|k, _| k.as_str() < key);
        put_event(e, &v)?;
    } else {
        e.store().delete_item(id)?;
        mail = Some(v.clone());
    }
    e.changed("calendar");
    if let Some(mut m) = mail.filter(|m| tell && !m.attendees.is_empty() && e.my_addresses().contains(&m.organizer.to_lowercase())) {
        m.cancelled = true;
        m.sequence += 1;
        let to = m.attendees.iter().map(|a| Person { name: a.name.clone(), email: a.email.clone() }).collect();
        invitation_mail(e, &m, "CANCEL", to, account, "")?;
    }
    Ok(())
}

fn sender(e: &Engine, account: i64) -> Result<(i64, Person)> {
    let all = e.accounts()?;
    let a = all.iter().find(|a| a.id == account && a.kind != "local").or_else(|| all.iter().find(|a| a.kind != "local")).ok_or_else(|| Error::new("no-account", ""))?;
    Ok((a.id, Person { name: a.display_name.clone(), email: a.email.clone() }))
}

fn when(v: &Event) -> String {
    let f = |s: &str| s.replace('T', " ");
    if v.all_day { f(&v.start) } else if v.start.get(..10) == v.end.get(..10) { format!("{} – {} ({})", f(&v.start), &v.end[11..], v.tz) } else { format!("{} – {} ({})", f(&v.start), f(&v.end), v.tz) }
}

fn invitation_mail(e: &Engine, v: &Event, method: &str, to: Vec<Person>, account: i64, comment: &str) -> Result<()> {
    let (id, _) = sender(e, account)?;
    let ko = e.settings()["language"] != "en";
    let subject = match method {
        "CANCEL" => format!("{} {}", if ko { "취소됨:" } else { "Cancelled:" }, v.title),
        "REPLY" => {
            let word = match (v.my_status.as_str(), ko) { ("ACCEPTED", true) => "수락:", ("ACCEPTED", _) => "Accepted:", ("TENTATIVE", true) => "미정:", ("TENTATIVE", _) => "Tentative:", (_, true) => "거절:", _ => "Declined:" };
            format!("{word} {}", v.title)
        }
        _ => v.title.clone(),
    };
    let x = crate::mime::escape;
    let html = format!("{}<p><b>{}</b><br>{}{}</p>{}", if comment.is_empty() { String::new() } else { format!("<p>{}</p>", x(comment)) }, x(&v.title), x(&when(v)), if v.location.is_empty() { String::new() } else { format!("<br>{}", x(&v.location)) }, if method == "REQUEST" { crate::mime::text_to_html(&v.description) } else { String::new() });
    // My own reminder and private notes stay here.
    let mut out = v.clone();
    out.reminder = -1;
    out.categories.clear();
    e.send_own(id, Outgoing { to, subject, html, importance: v.importance.max(1), calendar: ical::write(&[out], method, ""), calendar_method: method.into(), ..Default::default() })?;
    Ok(())
}

/// The meeting in a message, with what the calendar already holds and whether it collides.
pub fn invitation(e: &Engine, p: &Parsed) -> Result<Value> {
    if p.calendar.is_empty() { return Ok(Value::Null); }
    let Ok(c) = ical::parse(&p.calendar) else { return Ok(Value::Null) };
    let Some(v) = c.events.first() else { return Ok(Value::Null) };
    let mine = events(e)?.into_iter().find(|x| x.uid == v.uid);
    let tz = local();
    let first = ical::occurrences(v, 0, i64::MAX / 4, tz).into_iter().next();
    let clash: Vec<Value> = first.as_ref().map(|o| occurrences(e, o.start_ms, o.end_ms, true)).transpose()?.unwrap_or_default().into_iter().filter(|o| o.event.uid != v.uid && o.event.show_as != "free" && !o.event.all_day).map(|o| json!({ "title": o.event.title, "startMs": o.start_ms, "endMs": o.end_ms })).take(5).collect();
    Ok(json!({ "method": c.method, "event": v, "startMs": first.as_ref().map(|o| o.start_ms), "endMs": first.as_ref().map(|o| o.end_ms), "count": c.events.len(), "status": mine.as_ref().map(|m| m.my_status.clone()).unwrap_or_default(), "known": mine.is_some(), "outdated": mine.as_ref().is_some_and(|m| m.sequence > v.sequence), "conflicts": clash, "isOrganizer": e.my_addresses().contains(&v.organizer.to_lowercase()) }))
}

pub fn respond(e: &Engine, p: &Parsed, status: &str, comment: &str, send: bool, account: i64) -> Result<()> {
    if !matches!(status, "ACCEPTED" | "TENTATIVE" | "DECLINED") { return err("data", status); }
    let c = ical::parse(&p.calendar)?;
    let mine = e.my_addresses();
    let have = events(e)?;
    for v in &c.events {
        let mut v = v.clone();
        let old = have.iter().find(|x| x.uid == v.uid);
        v.id = old.map(|o| o.id.clone()).unwrap_or_default();
        v.calendar_id = old.map(|o| o.calendar_id.clone()).unwrap_or_else(|| "calendar".into());
        v.my_status = status.into();
        v.show_as = if status == "TENTATIVE" { "tentative".into() } else { v.show_as };
        if v.reminder < 0 { v.reminder = 15; }
        let me = v.attendees.iter().find(|a| mine.contains(&a.email.to_lowercase())).cloned().unwrap_or(Attendee { email: sender(e, account)?.1.email, ..Default::default() });
        for a in v.attendees.iter_mut().filter(|a| a.email.eq_ignore_ascii_case(&me.email)) { a.status = status.into(); }
        if status == "DECLINED" {
            if !v.id.is_empty() { e.store().delete_item(&v.id)?; e.changed("calendar"); }
        } else {
            put_event(e, &v)?;
        }
        if send && !v.organizer.is_empty() {
            let mut reply = v.clone();
            reply.attendees = vec![Attendee { status: status.into(), ..me }];
            let to = vec![Person { name: v.organizer_name.clone(), email: v.organizer.clone() }];
            invitation_mail(e, &reply, "REPLY", to, account, comment)?;
        }
    }
    Ok(())
}

/// Answers to my meetings and cancellations of others' are entered as they come in.
pub fn meeting_mail(e: &Engine, p: &Parsed) -> Result<()> {
    if p.calendar.is_empty() { return Ok(()); }
    let Ok(c) = ical::parse(&p.calendar) else { return Ok(()) };
    let from = p.headers.from.email.to_lowercase();
    for v in &c.events {
        let Some(mut mine) = events(e)?.into_iter().find(|x| x.uid == v.uid) else { continue };
        match c.method.as_str() {
            // Only the invited person can answer for themselves, and only the organizer can cancel.
            "REPLY" => {
                let Some(answer) = v.attendees.iter().find(|a| a.email.to_lowercase() == from) else { continue };
                for a in mine.attendees.iter_mut().filter(|a| a.email.to_lowercase() == from) { a.status = answer.status.clone(); }
                put_event(e, &mine)?;
            }
            "CANCEL" if mine.organizer.to_lowercase() == from && v.sequence >= mine.sequence => {
                mine.cancelled = true;
                mine.show_as = "free".into();
                mine.reminder = -1;
                put_event(e, &mine)?;
            }
            _ => {}
        }
    }
    Ok(())
}

/// The reminders showing now: events, tasks and flagged messages.
pub fn reminders(e: &Engine) -> Result<Vec<Value>> {
    let t = now();
    let hidden: HashMap<String, i64> = {
        let s = e.store();
        let mut q = s.db.prepare_cached("SELECT key, until FROM reminded")?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::new();
    let mut add = |key: String, at: i64, v: Value| {
        // A reminder put off comes back at its new time; one dismissed does not.
        let due = hidden.get(&key).copied().unwrap_or(at);
        if due <= t { let mut v = v; v["key"] = key.into(); out.push(v); }
    };
    for o in occurrences(e, t - 86_400_000, t + 28 * 86_400_000, true)? {
        if o.event.reminder >= 0 && !o.event.cancelled && o.end_ms.max(o.start_ms + 60_000) > t - 3_600_000 {
            add(format!("event:{}:{}", o.event.id, o.start_ms), o.start_ms - o.event.reminder * 60_000, json!({ "kind": "event", "id": o.event.id, "title": o.event.title, "location": o.event.location, "at": o.start_ms, "end": o.end_ms, "allDay": o.event.all_day }));
        }
    }
    for x in e.store().items("task", "")? {
        let at = x["reminder"].as_i64().unwrap_or(0);
        if at > 0 && x["done"] != true { add(format!("task:{}:{at}", x["id"].as_str().unwrap_or("")), at, json!({ "kind": "task", "id": x["id"], "title": x["title"], "at": at })); }
    }
    let s = e.store();
    let mut q = s.db.prepare_cached("SELECT id, subject, flag_reminder FROM messages WHERE flag_reminder>0 AND flag=1 AND gone=0")?;
    for row in q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))? {
        let (id, subject, at) = row?;
        add(format!("mail:{id}:{at}"), at, json!({ "kind": "mail", "id": id, "title": subject, "at": at }));
    }
    out.sort_by_key(|v| v["at"].as_i64());
    Ok(out)
}

/// `minutes` 0: dismissed; otherwise shown again after that long.
pub fn snooze_reminder(e: &Engine, keys: &[String], minutes: i64) -> Result<()> {
    let s = e.store();
    for k in keys {
        s.db.execute("INSERT OR REPLACE INTO reminded(key, until) VALUES(?1,?2)", params![k, if minutes > 0 { now() + minutes * 60_000 } else { i64::MAX }])?;
    }
    Ok(())
}

/// A task done; a repeated one makes the next.
pub fn finish_task(e: &Engine, id: &str, done: bool) -> Result<()> {
    let mut t = e.store().item(id)?.ok_or_else(|| Error::new("not-found", "task"))?;
    t["done"] = done.into();
    t["doneAt"] = if done { now().into() } else { 0.into() };
    let rule = t["rrule"].as_str().unwrap_or("").to_string();
    let due = t["due"].as_str().unwrap_or("").to_string();
    if done && !rule.is_empty() && !due.is_empty() {
        let next = ical::next_start(&due, &rule, &due);
        if !next.is_empty() {
            let mut n = t.clone();
            n["id"] = "".into();
            n["done"] = false.into();
            n["doneAt"] = 0.into();
            if let (Some(a), Some(b)) = (ical::wall(&due), ical::wall(&next)) {
                if let Some(r) = t["reminder"].as_i64().filter(|r| *r > 0) { n["reminder"] = (r + (b - a).num_milliseconds()).into(); }
            }
            n["due"] = next.into();
            if let Some(steps) = n["steps"].as_array_mut() { for s in steps { s["done"] = false.into(); } }
            n["parent"] = t["parent"].clone();
            e.store().put_item("task", &n, false)?;
            t["rrule"] = "".into();
        }
    }
    e.store().put_item("task", &t, false)?;
    e.changed("tasks");
    Ok(())
}

// ───────────────────────── collections on servers

fn auth(e: &Engine, c: &Value) -> Result<String> {
    let id = c["id"].as_str().unwrap_or("");
    let p = e.vault.get(&e.store(), &format!("dav:{id}"))?.ok_or_else(|| Error::new("no-password", c["name"].as_str().unwrap_or("")))?;
    Ok(dav::basic(c["source"]["user"].as_str().unwrap_or(""), &p))
}

/// Adds the calendars or address books found behind an address.
pub fn connect_dav(e: &Engine, url: &str, user: &str, password: &str, contacts: bool, chosen: Option<Vec<String>>) -> Result<Value> {
    let found = dav::find(url, &dav::basic(user, password), contacts)?;
    let Some(chosen) = chosen else { return Ok(found.iter().map(|f| json!({ "url": f.href, "name": f.name, "color": f.color })).collect()) };
    let kind = if contacts { "book" } else { "calendar" };
    for f in found.iter().filter(|f| chosen.contains(&f.href)) {
        let s = e.store();
        let old = s.items(kind, "")?.into_iter().find(|c| c["source"]["url"] == f.href.as_str());
        let id = s.put_item(kind, &json!({ "id": old.map(|o| o["id"].clone()).unwrap_or_default(), "name": if f.name.is_empty() { user } else { &f.name }, "color": if f.color.len() == 7 { &f.color } else { "#8e4ec6" }, "visible": true, "source": { "kind": if contacts { "carddav" } else { "caldav" }, "url": f.href, "user": user } }), false)?;
        e.vault.set(&s, &format!("dav:{id}"), password)?;
    }
    sync_all(e, true)?;
    e.changed(if contacts { "contacts" } else { "calendar" });
    Ok(json!(chosen.len()))
}

/// Every collection that lives on a server. `all` false: only those with changes waiting.
pub fn sync_all(e: &Engine, all: bool) -> Result<()> {
    let mut list = e.store().items("calendar", "")?;
    list.extend(e.store().items("book", "")?);
    for c in list {
        let id = c["id"].as_str().unwrap_or("").to_string();
        let kind = c["source"]["kind"].as_str().unwrap_or("local");
        let waiting: bool = e.store().db.query_row("SELECT EXISTS(SELECT 1 FROM items WHERE parent=?1 AND dirty=1)", [&id], |r| r.get(0))?;
        if kind == "local" || (!all && !waiting) { continue; }
        let r = if kind == "ics" { subscription(e, &c) } else { collection(e, &c, kind == "carddav") };
        let error = r.as_ref().err().map(|x| x.to_string()).unwrap_or_default();
        if error != e.store().kv(&format!("dav-error:{id}")).as_str().unwrap_or("") {
            e.store().set_kv(&format!("dav-error:{id}"), &error.clone().into())?;
            if !error.is_empty() { e.bus.send(json!({ "type": "warning", "text": format!("{}: {error}", c["name"].as_str().unwrap_or("")) })); }
        }
        if r.is_err() && waiting {
            // Tried again with the next full round, not every few seconds.
            e.store().db.execute("UPDATE items SET dirty=2 WHERE parent=?1 AND dirty=1", [&id])?;
        }
    }
    Ok(())
}

fn subscription(e: &Engine, c: &Value) -> Result<()> {
    let url = c["source"]["url"].as_str().unwrap_or("").replacen("webcal://", "https://", 1);
    let a = crate::web::request("GET", &url, None, &[], "")?;
    if a.status >= 400 { return err("server", format!("HTTP {}", a.status)); }
    let cal = ical::parse(&a.body)?;
    let id = c["id"].as_str().unwrap_or("");
    let s = e.store();
    let tx = s.db.unchecked_transaction()?;
    tx.execute("DELETE FROM items WHERE kind='event' AND parent=?1", [id])?;
    for (i, mut v) in cal.events.into_iter().enumerate() {
        v.id = format!("{id}:{i}");
        v.calendar_id = id.into();
        s.put_item("event", &serde_json::to_value(&v)?, false)?;
    }
    tx.commit()?;
    drop(s);
    e.changed("calendar");
    Ok(())
}

fn collection(e: &Engine, c: &Value, contacts: bool) -> Result<()> {
    let id = c["id"].as_str().unwrap_or("").to_string();
    let url = c["source"]["url"].as_str().unwrap_or("").to_string();
    let auth = auth(e, c)?;
    let (kind, mime, ext) = if contacts { ("contact", "text/vcard; charset=utf-8", "vcf") } else { ("event", "text/calendar; charset=utf-8", "ics") };
    // Changes made here go first.
    type Row = (String, String, String, String, bool);
    let dirty: Vec<Row> = {
        let s = e.store();
        let mut q = s.db.prepare("SELECT id, data, href, etag, gone FROM items WHERE parent=?1 AND dirty>0")?;
        let rows = q.query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for (item, data, href, etag, gone) in dirty {
        if gone {
            dav::delete(&href, &auth)?;
            e.store().db.execute("DELETE FROM items WHERE id=?1", [&item])?;
            continue;
        }
        let (text, uid) = if contacts { let v: Contact = serde_json::from_str(&data)?; (vcard::write(std::slice::from_ref(&v)), v.uid) } else { let v: Event = serde_json::from_str(&data)?; (ical::write(std::slice::from_ref(&v), "", ""), v.uid) };
        let target = if href.is_empty() { format!("{}/{}.{ext}", url.trim_end_matches('/'), crate::web::encode(&uid)) } else { href };
        match dav::put(&target, &auth, &etag, mime, &text) {
            // No version in the answer: fetched again below.
            Ok(new) => { e.store().db.execute("UPDATE items SET href=?2, etag=?3, dirty=0 WHERE id=?1", params![item, target, new])?; }
            // Changed on the server too: the server's one is kept.
            Err(x) if x.code == "conflict" => { e.store().db.execute("UPDATE items SET href=?2, etag='', dirty=0 WHERE id=?1", params![item, target])?; }
            Err(x) => return Err(x),
        }
    }
    let there = dav::versions(&url, &auth)?;
    let here: HashMap<String, (String, String)> = {
        let s = e.store();
        let mut q = s.db.prepare("SELECT href, id, etag FROM items WHERE parent=?1 AND href<>'' AND dirty=0")?;
        let rows = q.query_map([&id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut changed = false;
    for v in &there {
        let old = here.get(&v.href);
        if old.is_some_and(|o| o.1 == v.etag) { continue; }
        let a = dav::get(&v.href, &auth)?;
        let mut item = if contacts { vcard::parse(&a.body).into_iter().next().map(serde_json::to_value) } else { ical::parse(&a.body).ok().and_then(|c| c.events.into_iter().next()).map(serde_json::to_value) }.transpose()?.unwrap_or(Value::Null);
        if item.is_null() { continue; }
        item["id"] = old.map(|o| o.0.clone()).unwrap_or_default().into();
        item["parent"] = id.clone().into();
        let s = e.store();
        let new = s.put_item(kind, &item, false)?;
        s.db.execute("UPDATE items SET href=?2, etag=?3 WHERE id=?1", params![new, v.href, v.etag])?;
        changed = true;
    }
    for (href, (item, _)) in &here {
        if !there.iter().any(|v| &v.href == href) { e.store().db.execute("DELETE FROM items WHERE id=?1", [item])?; changed = true; }
    }
    if changed { e.changed(if contacts { "contacts" } else { "calendar" }); }
    Ok(())
}
