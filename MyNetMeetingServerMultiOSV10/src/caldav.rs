//! Two-way calendar sync with a CalDAV calendar (RFC 4791), beside the read-only feed (calendar.rs).
//!
//! Someone gives the server their calendar collection's address and sign-in (per calendar key: the
//! key their app sends with each `schedule`). Then:
//! - each meeting they schedule, change or remove is written to the calendar at once
//!   (`PUT <collection>/<meeting digits>.ics`, `DELETE` likewise);
//! - every minute (and on request) the server reads the calendar back (`REPORT calendar-query`): an
//!   event of theirs moved, made longer or shorter or renamed in the calendar program moves, changes
//!   or renames the meeting; one deleted there removes the meeting. The app hears of it.
//!
//! The sign-in is kept in the server's data folder (caldav.json), like the server's other secrets.

use crate::calendar::{days_from_civil, parse_stamp, unescape};
use crate::hub::Scheduled;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const T: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    /// The calendar collection (http(s); ends in '/').
    pub url: String,
    pub user: String,
    pub password: String,
    /// The server's address as the app reaches it (the join links in the events).
    pub base: String,
    /// The meetings written to the calendar (only those can be "deleted there").
    pub synced: Vec<String>,
    /// Meetings removed because they were deleted in the calendar (the app forgets them too).
    pub removed: Vec<String>,
    /// The last sync (ms) and what went wrong then (empty: nothing).
    pub last: u64,
    pub error: String,
    /// When each meeting was last written (ms): a read of the calendar begun before then may not
    /// have the change yet, and is not taken for that meeting.
    pub written: std::collections::HashMap<String, u64>,
}

/// An event of ours as the calendar has it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Event {
    pub uid: String,
    /// UTC ms; 0 when the calendar's time cannot be read (an all-day event, an unknown zone).
    pub start: u64,
    pub minutes: u64,
    pub title: String,
}

/// What the calendar changed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    Moved { code: String, start: u64, minutes: u64, title: String },
    Removed { code: String },
}

pub fn collection(url: &str) -> String {
    let u = url.trim();
    if u.ends_with('/') { u.to_string() } else { format!("{u}/") }
}

fn object_url(acc: &Account, code: &str) -> String {
    format!("{}{}.ics", collection(&acc.url), code.chars().filter(char::is_ascii_digit).collect::<String>())
}

fn auth(acc: &Account) -> String {
    if acc.user.is_empty() && acc.password.is_empty() {
        return String::new();
    }
    format!("Authorization: Basic {}\r\n", base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", acc.user, acc.password)))
}

fn status_error(status: u16) -> String {
    match status {
        401 | 403 => "caldav.denied".into(),
        404 => "caldav.notFound".into(),
        s => format!("caldav.status ({s})"),
    }
}

/// Whether the address is a calendar the sign-in may use (PROPFIND of its resource type).
pub fn check(acc: &Account) -> Result<(), String> {
    let body = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>"#;
    let r = crate::outnet::request_with("PROPFIND", &collection(&acc.url), &format!("{}Depth: 0\r\n", auth(acc)), "application/xml; charset=utf-8", body.as_bytes(), T).map_err(|e| format!("caldav.unreachable ({e})"))?;
    if r.status != 207 {
        return Err(status_error(r.status));
    }
    let doc = crate::xmlsig::parse(&String::from_utf8_lossy(&r.body)).map_err(|_| "caldav.badAnswer".to_string())?;
    if !doc.all().iter().any(|e| e.is("urn:ietf:params:xml:ns:caldav", "calendar")) {
        return Err("caldav.notCalendar".into());
    }
    Ok(())
}

/// Writes one meeting to the calendar.
pub fn put(acc: &Account, m: &Scheduled, now_ms: u64) -> Result<(), String> {
    let text = crate::calendar::object(m, &acc.base, now_ms);
    let r = crate::outnet::request_with("PUT", &object_url(acc, &m.code), &auth(acc), "text/calendar; charset=utf-8", text.as_bytes(), T).map_err(|e| format!("caldav.unreachable ({e})"))?;
    if (200..300).contains(&r.status) { Ok(()) } else { Err(status_error(r.status)) }
}

/// Takes one meeting out of the calendar (one already gone is fine).
pub fn delete(acc: &Account, code: &str) -> Result<(), String> {
    let r = crate::outnet::request_with("DELETE", &object_url(acc, code), &auth(acc), "", b"", T).map_err(|e| format!("caldav.unreachable ({e})"))?;
    if (200..300).contains(&r.status) || r.status == 404 { Ok(()) } else { Err(status_error(r.status)) }
}

/// Every event of ours in the calendar.
pub fn list(acc: &Account) -> Result<Vec<Event>, String> {
    let body = r#"<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"/></c:comp-filter></c:filter></c:calendar-query>"#;
    let r = crate::outnet::request_with("REPORT", &collection(&acc.url), &format!("{}Depth: 1\r\n", auth(acc)), "application/xml; charset=utf-8", body.as_bytes(), T).map_err(|e| format!("caldav.unreachable ({e})"))?;
    if r.status != 207 {
        return Err(status_error(r.status));
    }
    let doc = crate::xmlsig::parse(&String::from_utf8_lossy(&r.body)).map_err(|_| "caldav.badAnswer".to_string())?;
    Ok(doc.all().iter().filter(|e| e.is("urn:ietf:params:xml:ns:caldav", "calendar-data")).flat_map(|e| parse_events(&e.text())).filter(|e| e.uid.ends_with("@mynetmeeting")).collect())
}

/// The events of an iCalendar text (only the main event of a repeating one, not its exceptions).
pub fn parse_events(text: &str) -> Vec<Event> {
    // Folded lines joined again.
    let mut lines: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let l = raw.strip_suffix('\r').unwrap_or(raw);
        if (l.starts_with(' ') || l.starts_with('\t')) && !lines.is_empty() {
            lines.last_mut().unwrap().push_str(&l[1..]);
        } else {
            lines.push(l.to_string());
        }
    }
    let zones = parse_zones(&lines);
    let mut out = Vec::new();
    let mut ev: Option<Vec<(String, String, String)>> = None; // name, params, value
    let mut depth = 0; // inside VALARM and such
    for l in &lines {
        let Some((head, value)) = l.split_once(':') else { continue };
        let (name, params) = head.split_once(';').unwrap_or((head, ""));
        let name = name.to_ascii_uppercase();
        match (name.as_str(), value) {
            ("BEGIN", "VEVENT") => ev = Some(Vec::new()),
            ("BEGIN", _) if ev.is_some() => depth += 1,
            ("END", "VEVENT") => {
                if let Some(props) = ev.take() {
                    if let Some(e) = event_of(&props, &zones) {
                        out.push(e);
                    }
                }
            }
            ("END", _) if ev.is_some() => depth -= 1,
            _ => {
                if let (Some(props), 0) = (ev.as_mut(), depth) {
                    props.push((name, params.to_string(), value.to_string()));
                }
            }
        }
    }
    out
}

fn event_of(props: &[(String, String, String)], zones: &[Zone]) -> Option<Event> {
    let get = |k: &str| props.iter().find(|(n, _, _)| n == k);
    if get("RECURRENCE-ID").is_some() {
        return None;
    }
    let uid = get("UID")?.2.trim().to_string();
    let time = |p: &(String, String, String)| -> Option<i64> {
        let params = p.1.to_ascii_uppercase();
        if params.contains("VALUE=DATE") && !params.contains("VALUE=DATE-TIME") {
            return None;
        }
        let (local, utc) = parse_stamp(&p.2)?;
        if utc {
            return Some(local);
        }
        match p.1.split(';').find_map(|x| x.strip_prefix("TZID=")) {
            Some(tz) => {
                let tz = tz.trim_matches('"');
                let z = zones.iter().find(|z| z.id == tz)?;
                Some(local - z.offset_at(local))
            }
            None => Some(local), // a floating time: read as UTC
        }
    };
    let start = get("DTSTART").and_then(time);
    let end = get("DTEND").and_then(time).or_else(|| Some(start? + duration(&get("DURATION")?.2)?));
    let (start, minutes) = match (start, end) {
        (Some(s), Some(e)) if s >= 0 && e > s => (s as u64 * 1000, ((e - s) / 60) as u64),
        _ => (0, 0),
    };
    Some(Event { uid, start, minutes, title: get("SUMMARY").map(|p| unescape(&p.2)).unwrap_or_default() })
}

/// An iCalendar duration (PT1H30M, P1D, -PT5M…) in seconds.
fn duration(s: &str) -> Option<i64> {
    let s = s.trim();
    let (sign, s) = match s.strip_prefix('-') {
        Some(r) => (-1, r),
        None => (1, s.strip_prefix('+').unwrap_or(s)),
    };
    let s = s.strip_prefix('P')?;
    let mut total = 0i64;
    let mut num = String::new();
    for c in s.chars() {
        match c {
            '0'..='9' => num.push(c),
            'T' => {}
            'W' | 'D' | 'H' | 'M' | 'S' => {
                let n: i64 = num.parse().ok()?;
                num.clear();
                total += n * match c { 'W' => 604_800, 'D' => 86_400, 'H' => 3600, 'M' => 60, _ => 1 };
            }
            _ => return None,
        }
    }
    Some(sign * total)
}

/// A time zone as the calendar text describes it (VTIMEZONE): its standard and daylight parts.
struct Zone {
    id: String,
    parts: Vec<ZonePart>,
}

struct ZonePart {
    /// Local time the part begins (seconds, as if UTC) and its offsets (seconds east of UTC).
    start: i64,
    from: i64,
    to: i64,
    /// Yearly rule: month, week (1..5, -1 last), weekday (0 = Sunday).
    rule: Option<(i64, i64, i64)>,
}

fn utc_offset(s: &str) -> Option<i64> {
    let s = s.trim();
    let sign = if s.starts_with('-') { -1 } else { 1 };
    let d = s.trim_start_matches(['+', '-']);
    let n = |a: usize, b: usize| d.get(a..b).and_then(|x| x.parse::<i64>().ok());
    Some(sign * (n(0, 2)? * 3600 + n(2, 4)? * 60 + n(4, 6).unwrap_or(0)))
}

fn parse_zones(lines: &[String]) -> Vec<Zone> {
    let mut zones = Vec::new();
    let mut zone: Option<Zone> = None;
    let mut part: Option<ZonePart> = None;
    for l in lines {
        let Some((head, value)) = l.split_once(':') else { continue };
        let name = head.split(';').next().unwrap_or("").to_ascii_uppercase();
        match (name.as_str(), value.trim()) {
            ("BEGIN", "VTIMEZONE") => zone = Some(Zone { id: String::new(), parts: Vec::new() }),
            ("END", "VTIMEZONE") => zones.extend(zone.take()),
            ("BEGIN", "STANDARD" | "DAYLIGHT") if zone.is_some() => part = Some(ZonePart { start: 0, from: 0, to: 0, rule: None }),
            ("END", "STANDARD" | "DAYLIGHT") => {
                if let (Some(z), Some(p)) = (zone.as_mut(), part.take()) {
                    z.parts.push(p);
                }
            }
            ("TZID", v) if part.is_none() => {
                if let Some(z) = zone.as_mut() {
                    z.id = v.to_string();
                }
            }
            ("DTSTART", v) => {
                if let Some(p) = part.as_mut() {
                    p.start = parse_stamp(v).map(|x| x.0).unwrap_or(0);
                }
            }
            ("TZOFFSETFROM", v) => {
                if let Some(p) = part.as_mut() {
                    p.from = utc_offset(v).unwrap_or(0);
                }
            }
            ("TZOFFSETTO", v) => {
                if let Some(p) = part.as_mut() {
                    p.to = utc_offset(v).unwrap_or(0);
                }
            }
            ("RRULE", v) => {
                if let Some(p) = part.as_mut() {
                    let get = |k: &str| v.split(';').find_map(|x| x.strip_prefix(k).map(str::to_string));
                    let month = get("BYMONTH=").and_then(|m| m.parse::<i64>().ok());
                    let day = get("BYDAY=").and_then(|d| {
                        let wd = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"].iter().position(|w| d.ends_with(w))? as i64;
                        let n = d[..d.len() - 2].parse::<i64>().unwrap_or(1);
                        Some((n, wd))
                    });
                    if let (Some(m), Some((n, wd))) = (month, day) {
                        p.rule = Some((m, n, wd));
                    }
                }
            }
            _ => {}
        }
    }
    zones
}

impl Zone {
    /// The offset in force at a local time (seconds east of UTC).
    fn offset_at(&self, local: i64) -> i64 {
        let year = |t: i64| crate::calendar::stamp((t.max(0) as u64) * 1000)[..4].parse::<i64>().unwrap_or(1970);
        let y = year(local);
        // Every change of offset near this time: (local time it happens, offset after it).
        let mut changes: Vec<(i64, i64, i64)> = Vec::new();
        for p in &self.parts {
            match p.rule {
                Some((month, week, wd)) => {
                    let tod = p.start.rem_euclid(86_400);
                    for yy in [y - 1, y] {
                        let day = nth_weekday(yy, month, week, wd);
                        let at = day * 86_400 + tod;
                        if at >= p.start {
                            changes.push((at, p.to, p.from));
                        }
                    }
                }
                None => changes.push((p.start, p.to, p.from)),
            }
        }
        changes.sort();
        match changes.iter().rev().find(|c| c.0 <= local) {
            Some(c) => c.1,
            None => changes.first().map(|c| c.2).unwrap_or(0),
        }
    }
}

/// The day (since 1970) of the `week`th (1..5; -1: last) weekday `wd` (0 = Sunday) of a month.
fn nth_weekday(y: i64, month: i64, week: i64, wd: i64) -> i64 {
    let weekday = |day: i64| (day + 4).rem_euclid(7);
    if week < 0 {
        let (ny, nm) = if month == 12 { (y + 1, 1) } else { (y, month + 1) };
        let last = days_from_civil(ny, nm, 1) - 1;
        last - (weekday(last) - wd).rem_euclid(7) + (week + 1) * 7
    } else {
        let first = days_from_civil(y, month, 1);
        first + (wd - weekday(first)).rem_euclid(7) + (week - 1) * 7
    }
}

/// What the calendar changed in the meetings of `items` (those written to it are in `synced`).
pub fn changes(items: &[&Scheduled], synced: &[String], events: &[Event]) -> Vec<Change> {
    let mut out = Vec::new();
    for m in items.iter().filter(|m| m.repeat != "always" && m.start > 0) {
        let uid = crate::calendar::uid(&m.code);
        match events.iter().find(|e| e.uid == uid) {
            Some(e) => {
                let start = if e.start == 0 { m.start } else { e.start };
                let minutes = if e.minutes == 0 { m.minutes } else { e.minutes.clamp(5, 24 * 60) };
                let title: String = e.title.trim().chars().take(100).collect();
                let title = if title.is_empty() { m.title.clone() } else { title };
                if start != m.start || minutes != m.minutes || title != m.title {
                    out.push(Change::Moved { code: m.code.clone(), start, minutes, title });
                }
            }
            None if synced.contains(&m.code) => out.push(Change::Removed { code: m.code.clone() }),
            None => {}
        }
    }
    out
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::model::Settings;

    pub fn item(code: &str, start: u64) -> Scheduled {
        Scheduled { code: code.into(), title: "Plan".into(), passcode_salt: String::new(), passcode_hash: String::new(), host_key: "hk".into(), start, minutes: 30, repeat: "none".into(), settings: Settings::default(), created_at: start, owner: "Ann".into(), calendar: "k".repeat(20), account: String::new(), invitees: Vec::new() }
    }

    #[test]
    fn events_are_read_with_their_zones() {
        let text = "BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/Berlin\r\nBEGIN:DAYLIGHT\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nDTSTART:19700329T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nEND:DAYLIGHT\r\nBEGIN:STANDARD\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nDTSTART:19701025T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n\
BEGIN:VEVENT\r\nUID:1234567890@mynetmeeting\r\nDTSTART;TZID=Europe/Berlin:20260702T100000\r\nDTEND;TZID=Europe/Berlin:20260702T113000\r\nSUMMARY:Plan\\, moved\r\nBEGIN:VALARM\r\nSUMMARY:not this\r\nEND:VALARM\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:2@mynetmeeting\r\nDTSTART;TZID=Europe/Berlin:20260115T100000\r\nDURATION:PT45M\r\nSUMMARY:Winter\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:3@mynetmeeting\r\nDTSTART:20260102T0304\r\n 05Z\r\nDTEND:20260102T040405Z\r\nSUMMARY:Folded\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:3@mynetmeeting\r\nRECURRENCE-ID:20260109T030405Z\r\nDTSTART:20260109T050405Z\r\nDTEND:20260109T060405Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let ev = parse_events(text);
        assert_eq!(ev.len(), 3, "{ev:?}");
        // Summer in Berlin: UTC+2; winter: UTC+1.
        assert_eq!(crate::calendar::stamp(ev[0].start), "20260702T080000Z");
        assert_eq!((ev[0].minutes, ev[0].title.as_str()), (90, "Plan, moved"));
        assert_eq!((crate::calendar::stamp(ev[1].start).as_str(), ev[1].minutes), ("20260115T090000Z", 45));
        assert_eq!((crate::calendar::stamp(ev[2].start).as_str(), ev[2].minutes), ("20260102T030405Z", 60));
        // The day of the change: before 2:00 still UTC+1, after 3:00 UTC+2 (2026-03-29).
        let zones = parse_zones(&text.split("\r\n").map(str::to_string).collect::<Vec<_>>());
        let at = |s: &str| parse_stamp(s).unwrap().0;
        assert_eq!(zones[0].offset_at(at("20260329T013000")), 3600);
        assert_eq!(zones[0].offset_at(at("20260329T033000")), 7200);
        assert_eq!(zones[0].offset_at(at("20261025T040000")), 3600);
        assert_eq!(duration("P1DT2H"), Some(93_600));
        let short = parse_events("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1711976528@mynetmeeting\r\nDTSTART:20310106T020000Z\r\nDURATION:PT1H\r\nSUMMARY:Roadmap (moved)\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
        assert_eq!((short.len(), short.first().map(|e| e.minutes)), (1, Some(60)), "{short:?}");
    }

    #[test]
    fn what_the_calendar_changed() {
        let a = item("123-4567-890", 1_767_323_045_000);
        let b = item("234-5678-901", 1_767_323_045_000);
        let c = item("345-6789-012", 1_767_323_045_000);
        let same = Event { uid: crate::calendar::uid(&a.code), start: a.start, minutes: 30, title: "Plan".into() };
        let moved = Event { uid: crate::calendar::uid(&b.code), start: b.start + 3_600_000, minutes: 60, title: "Plan".into() };
        let got = changes(&[&a, &b, &c], &[a.code.clone(), b.code.clone(), c.code.clone()], &[same.clone(), moved]);
        assert_eq!(got, vec![Change::Moved { code: b.code.clone(), start: b.start + 3_600_000, minutes: 60, title: "Plan".into() }, Change::Removed { code: c.code.clone() }]);
        // Not written yet: not "deleted there".
        assert_eq!(changes(&[&c], &[], &[same]), vec![]);
    }
}
