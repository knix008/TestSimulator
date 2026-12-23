//! Calendars: iCalendar files (RFC 5545), repeated events, meeting requests and answers.
//! An event keeps its times as wall-clock times in its own time zone, so "every Monday at 10"
//! stays at 10 when the clocks change.
use crate::error::{err, Result};
use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Weekday};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Attendee {
    pub name: String,
    pub email: String,
    /// NEEDS-ACTION, ACCEPTED, TENTATIVE, DECLINED
    pub status: String,
    pub optional: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Event {
    pub id: String,
    pub calendar_id: String,
    pub uid: String,
    pub title: String,
    pub location: String,
    /// The chosen point on the map, as calendar files write it: "37.5118;127.0592"; or empty.
    pub geo: String,
    pub description: String,
    /// "2026-12-23T10:00" in `tz`; "2026-12-23" for all-day events.
    pub start: String,
    /// The end is not part of the event (an all-day event of one day ends the next day).
    pub end: String,
    pub all_day: bool,
    pub tz: String,
    /// "FREQ=WEEKLY;BYDAY=MO" or empty.
    pub rrule: String,
    /// Starts of the occurrences taken out.
    pub exdates: Vec<String>,
    /// Occurrences changed on their own: original start → the event as it is then.
    pub overrides: BTreeMap<String, Box<Event>>,
    /// Minutes before the start; -1: none.
    pub reminder: i64,
    /// busy, free, tentative, oof
    pub show_as: String,
    pub categories: Vec<String>,
    pub private: bool,
    pub importance: i64,
    pub organizer: String,
    pub organizer_name: String,
    pub attendees: Vec<Attendee>,
    /// My own answer to an invitation: "", ACCEPTED, TENTATIVE, DECLINED
    pub my_status: String,
    pub cancelled: bool,
    pub sequence: i64,
    pub url: String,
}

/// One occurrence on the calendar.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub start_ms: i64,
    pub end_ms: i64,
    /// The start the repetition rule gives: names the occurrence.
    pub key: String,
    #[serde(flatten)]
    pub event: Event,
}

pub fn zone(name: &str) -> Tz {
    if let Ok(tz) = name.parse() {
        return tz;
    }
    // Names Windows programs write.
    match name.trim_matches('"') {
        "Korea Standard Time" => Tz::Asia__Seoul,
        "Tokyo Standard Time" => Tz::Asia__Tokyo,
        "China Standard Time" => Tz::Asia__Shanghai,
        "Taipei Standard Time" => Tz::Asia__Taipei,
        "Singapore Standard Time" => Tz::Asia__Singapore,
        "SE Asia Standard Time" => Tz::Asia__Bangkok,
        "India Standard Time" => Tz::Asia__Kolkata,
        "AUS Eastern Standard Time" => Tz::Australia__Sydney,
        "GMT Standard Time" => Tz::Europe__London,
        "W. Europe Standard Time" => Tz::Europe__Berlin,
        "Romance Standard Time" => Tz::Europe__Paris,
        "Central Europe Standard Time" | "Central European Standard Time" => Tz::Europe__Warsaw,
        "Russian Standard Time" => Tz::Europe__Moscow,
        "Eastern Standard Time" => Tz::America__New_York,
        "Central Standard Time" => Tz::America__Chicago,
        "Mountain Standard Time" => Tz::America__Denver,
        "Pacific Standard Time" => Tz::America__Los_Angeles,
        "E. South America Standard Time" => Tz::America__Sao_Paulo,
        "UTC" | "Greenwich Standard Time" | "Z" => Tz::UTC,
        _ => crate::util::local_zone().parse().unwrap_or(Tz::UTC),
    }
}

pub fn wall(s: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")).ok().or_else(|| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok().map(|d| d.and_time(NaiveTime::MIN)))
}

fn show(t: NaiveDateTime, all_day: bool) -> String {
    t.format(if all_day { "%Y-%m-%d" } else { "%Y-%m-%dT%H:%M" }).to_string()
}

/// Wall-clock time → moment. A time the clock change skips moves forward by the gap.
pub fn moment(t: NaiveDateTime, tz: Tz) -> i64 {
    match tz.from_local_datetime(&t) {
        chrono::LocalResult::Single(d) | chrono::LocalResult::Ambiguous(d, _) => d.timestamp_millis(),
        chrono::LocalResult::None => tz.from_local_datetime(&(t + Duration::hours(1))).earliest().map(|d| d.timestamp_millis()).unwrap_or_else(|| t.and_utc().timestamp_millis()),
    }
}

#[derive(Debug, Clone, Default)]
struct Rule {
    freq: String,
    interval: i64,
    count: Option<usize>,
    until: Option<NaiveDateTime>,
    until_utc: bool,
    by_day: Vec<(i32, Weekday)>,
    by_month_day: Vec<i32>,
    by_month: Vec<u32>,
    by_set_pos: Vec<i32>,
    week_start: Option<Weekday>,
}

fn weekday(s: &str) -> Option<Weekday> {
    Some(match s {
        "MO" => Weekday::Mon,
        "TU" => Weekday::Tue,
        "WE" => Weekday::Wed,
        "TH" => Weekday::Thu,
        "FR" => Weekday::Fri,
        "SA" => Weekday::Sat,
        "SU" => Weekday::Sun,
        _ => return None,
    })
}

fn rule(text: &str) -> Option<Rule> {
    let mut r = Rule { interval: 1, ..Default::default() };
    for part in text.trim_start_matches("RRULE:").split(';') {
        let (k, v) = part.split_once('=')?;
        match k.to_uppercase().as_str() {
            "FREQ" => r.freq = v.to_uppercase(),
            "INTERVAL" => r.interval = v.parse::<i64>().ok()?.clamp(1, 10_000),
            "COUNT" => r.count = v.parse().ok(),
            "UNTIL" => {
                r.until_utc = v.ends_with('Z');
                r.until = stamp(v).map(|t| if v.len() == 8 { t + Duration::hours(24) - Duration::seconds(1) } else { t });
            }
            "BYDAY" => r.by_day = v.split(',').filter_map(|d| {
                let d = d.trim();
                let at = d.len().checked_sub(2)?;
                Some((d.get(..at)?.trim_start_matches('+').parse().unwrap_or(0), weekday(d.get(at..)?)?))
            }).collect(),
            "BYMONTHDAY" => r.by_month_day = v.split(',').filter_map(|d| d.parse().ok()).collect(),
            "BYMONTH" => r.by_month = v.split(',').filter_map(|d| d.parse().ok()).collect(),
            "BYSETPOS" => r.by_set_pos = v.split(',').filter_map(|d| d.parse().ok()).collect(),
            "WKST" => r.week_start = weekday(v),
            _ => {}
        }
    }
    matches!(r.freq.as_str(), "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY").then_some(r)
}

fn month_days(y: i32, m: u32) -> i32 {
    let next = if m == 12 { NaiveDate::from_ymd_opt(y + 1, 1, 1) } else { NaiveDate::from_ymd_opt(y, m + 1, 1) };
    next.and_then(|d| d.pred_opt()).map(|d| d.day() as i32).unwrap_or(30)
}

/// The days of one month the rule names.
fn days_in_month(r: &Rule, y: i32, m: u32, fallback: u32) -> Vec<NaiveDate> {
    let n = month_days(y, m);
    let mut days: Vec<i32> = Vec::new();
    let listed: Vec<i32> = r.by_month_day.iter().map(|&d| if d < 0 { n + 1 + d } else { d }).filter(|d| (1..=n).contains(d)).collect();
    if !r.by_day.is_empty() {
        for &(nth, wd) in &r.by_day {
            let all: Vec<i32> = (1..=n).filter(|&d| NaiveDate::from_ymd_opt(y, m, d as u32).is_some_and(|x| x.weekday() == wd)).collect();
            match nth {
                0 => days.extend(all),
                k if k > 0 => days.extend(all.get(k as usize - 1)),
                k => days.extend(all.len().checked_sub(k.unsigned_abs() as usize).and_then(|i| all.get(i))),
            }
        }
        if !r.by_month_day.is_empty() {
            days.retain(|d| listed.contains(d));
        }
    } else if !r.by_month_day.is_empty() {
        days = listed;
    } else if fallback as i32 <= n {
        days.push(fallback as i32);
    }
    days.sort_unstable();
    days.dedup();
    days.iter().filter_map(|&d| NaiveDate::from_ymd_opt(y, m, d as u32)).collect()
}

/// The starts of a repeated event up to `limit`, the first one included.
fn starts(first: NaiveDateTime, text: &str, tz: Tz, limit: NaiveDateTime) -> Vec<NaiveDateTime> {
    let Some(r) = rule(text) else { return vec![first] };
    let until = r.until.map(|u| if r.until_utc { tz.from_utc_datetime(&u).naive_local() } else { u });
    let day = first.date();
    let time = first.time();
    let mut out: Vec<NaiveDateTime> = Vec::new();
    let week_start = r.week_start.unwrap_or(Weekday::Mon);
    let mut step = 0i64;
    // A rule that never matches (30 February) ends here.
    while step < 200_000 {
        let mut set: Vec<NaiveDate> = match r.freq.as_str() {
            "DAILY" => {
                let Some(d) = day.checked_add_signed(Duration::days(step * r.interval)) else { break };
                let ok = (r.by_month.is_empty() || r.by_month.contains(&d.month())) && (r.by_day.is_empty() || r.by_day.iter().any(|x| x.1 == d.weekday())) && (r.by_month_day.is_empty() || r.by_month_day.contains(&(d.day() as i32)));
                if ok { vec![d] } else { Vec::new() }
            }
            "WEEKLY" => {
                let back = day.weekday().days_since(week_start) as i64;
                let Some(monday) = day.checked_add_signed(Duration::days(step * r.interval * 7 - back)) else { break };
                let days: Vec<Weekday> = if r.by_day.is_empty() { vec![day.weekday()] } else { r.by_day.iter().map(|d| d.1).collect() };
                (0..7).map(|i| monday + Duration::days(i)).filter(|d| days.contains(&d.weekday()) && (r.by_month.is_empty() || r.by_month.contains(&d.month()))).collect()
            }
            "MONTHLY" => {
                let index = i64::from(day.year()) * 12 + i64::from(day.month0()) + step * r.interval;
                let (y, m) = ((index / 12) as i32, (index % 12) as u32 + 1);
                if y > 9000 {
                    break;
                }
                if r.by_month.is_empty() || r.by_month.contains(&m) { days_in_month(&r, y, m, day.day()) } else { Vec::new() }
            }
            _ => {
                let y = day.year() + (step * r.interval) as i32;
                if y > 9000 {
                    break;
                }
                let months = if r.by_month.is_empty() { vec![day.month()] } else { r.by_month.clone() };
                months.iter().filter(|m| (1..=12).contains(*m)).flat_map(|&m| days_in_month(&r, y, m, day.day())).collect()
            }
        };
        set.sort_unstable();
        if !r.by_set_pos.is_empty() {
            let n = set.len() as i32;
            set = r.by_set_pos.iter().filter_map(|&p| if p > 0 { set.get(p as usize - 1) } else { usize::try_from(n + p).ok().and_then(|i| set.get(i)) }).copied().collect();
            set.sort_unstable();
        }
        let period_start = match r.freq.as_str() {
            "DAILY" => day.checked_add_signed(Duration::days(step * r.interval)),
            "WEEKLY" => day.checked_add_signed(Duration::days((step * r.interval - 1) * 7)),
            "MONTHLY" => { let i = i64::from(day.year()) * 12 + i64::from(day.month0()) + step * r.interval; NaiveDate::from_ymd_opt((i / 12) as i32, (i % 12) as u32 + 1, 1) }
            _ => NaiveDate::from_ymd_opt(day.year() + (step * r.interval) as i32, 1, 1),
        };
        for d in set {
            let t = d.and_time(time);
            if t < first {
                continue;
            }
            if until.is_some_and(|u| t > u) || t > limit || r.count.is_some_and(|c| out.len() >= c) {
                return out;
            }
            out.push(t);
        }
        if period_start.is_none_or(|p| p.and_time(NaiveTime::MIN) > limit) {
            break;
        }
        step += 1;
    }
    out
}

/// The occurrences of an event that touch [from, to) (milliseconds). All-day events use `local`.
pub fn occurrences(e: &Event, from: i64, to: i64, local: Tz) -> Vec<Occurrence> {
    let (Some(first), Some(last)) = (wall(&e.start), wall(&e.end)) else { return Vec::new() };
    let tz = if e.all_day { local } else { zone(&e.tz) };
    let length = last - first;
    let limit = DateTime::from_timestamp_millis(to).map(|d| d.with_timezone(&tz).naive_local()).unwrap_or(first) + Duration::days(1);
    let all = if e.rrule.is_empty() { vec![first] } else { starts(first, &e.rrule, tz, limit) };
    let mut out = Vec::new();
    let mut push = |ev: &Event, s: NaiveDateTime, len: Duration, key: String, tz: Tz| {
        let (a, b) = (moment(s, tz), moment(s + len, tz));
        if a < to && (b > from || (a == b && a >= from)) {
            let mut event = ev.clone();
            event.overrides.clear();
            out.push(Occurrence { start_ms: a, end_ms: b, key, event });
        }
    };
    for s in all {
        let key = show(s, e.all_day);
        if e.exdates.contains(&key) {
            continue;
        }
        match e.overrides.get(&key) {
            Some(o) => {
                if let (Some(a), Some(b)) = (wall(&o.start), wall(&o.end)) {
                    push(o, a, b - a, key, if o.all_day { local } else { zone(&o.tz) });
                }
            }
            None => push(e, s, length, key, tz),
        }
    }
    out
}

/// The next start of a repeated task or event after `after` ("" when it has ended).
pub fn next_start(start: &str, rrule: &str, after: &str) -> String {
    let (Some(first), Some(after)) = (wall(start), wall(after)) else { return String::new() };
    let all_day = !start.contains('T');
    starts(first, rrule, Tz::UTC, after + Duration::days(366 * 9)).into_iter().find(|t| *t > after).map(|t| show(t, all_day)).unwrap_or_default()
}

// ───────────────────────── files

fn stamp(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim_end_matches('Z');
    NaiveDateTime::parse_from_str(s, "%Y%m%dT%H%M%S").ok().or_else(|| NaiveDate::parse_from_str(s, "%Y%m%d").ok().map(|d| d.and_time(NaiveTime::MIN)))
}

/// A content line: name, parameters, value.
pub struct Line {
    pub name: String,
    pub params: Vec<(String, String)>,
    pub value: String,
}
impl Line {
    pub fn param(&self, name: &str) -> &str {
        self.params.iter().find(|p| p.0 == name).map(|p| p.1.as_str()).unwrap_or("")
    }
}

pub fn lines(text: &str) -> Vec<Line> {
    let unfolded = text.replace("\r\n", "\n").replace("\n ", "").replace("\n\t", "");
    unfolded.lines().filter_map(|l| {
        let mut quoted = false;
        let colon = l.char_indices().find(|&(_, c)| { if c == '"' { quoted = !quoted; } c == ':' && !quoted })?.0;
        let (head, value) = (&l[..colon], &l[colon + 1..]);
        let mut quoted = false;
        let mut parts = head.split(|c| { if c == '"' { quoted = !quoted; } c == ';' && !quoted });
        // vCards group properties: "item1.EMAIL".
        let name = parts.next()?.rsplit('.').next()?.trim().to_uppercase();
        let params = parts.map(|p| { let (k, v) = p.split_once('=').unwrap_or(("TYPE", p)); (k.to_uppercase(), v.trim_matches('"').to_string()) }).collect();
        Some(Line { name, params, value: value.to_string() })
    }).collect()
}

pub fn unescape(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '\\' {
            match it.next() {
                Some('n' | 'N') => out.push('\n'),
                Some(c) => out.push(c),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

pub fn esc(s: &str) -> String {
    s.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace("\r\n", "\\n").replace(['\n', '\r'], "\\n")
}

/// Lines longer than 75 bytes are folded.
pub fn fold(line: &str) -> String {
    let mut out = String::new();
    let mut n = 0;
    for c in line.chars() {
        if n + c.len_utf8() > 73 {
            out.push_str("\r\n ");
            n = 1;
        }
        out.push(c);
        n += c.len_utf8();
    }
    out + "\r\n"
}

/// "PT15M", "-P1DT2H" → minutes (negative before).
fn duration(s: &str) -> Option<i64> {
    let negative = s.starts_with('-');
    let (mut total, mut number, mut time) = (0i64, 0i64, false);
    for c in s.trim_start_matches(['-', '+']).chars() {
        match c {
            'P' => {}
            'T' => time = true,
            '0'..='9' => number = number.saturating_mul(10).saturating_add(c as i64 - 48).min(10_000_000),
            _ => {
                total += number * match c { 'W' => 10080, 'D' => 1440, 'H' => 60, 'M' if time => 1, 'S' => 0, _ => return None };
                number = 0;
            }
        }
    }
    Some(if negative { -total } else { total })
}

#[derive(Default)]
pub struct Calendar {
    pub method: String,
    pub name: String,
    pub events: Vec<Event>,
}

pub fn parse(text: &str) -> Result<Calendar> {
    if !text.contains("BEGIN:VCALENDAR") && !text.contains("BEGIN:VEVENT") {
        return err("data", "no calendar in this file");
    }
    let mut cal = Calendar::default();
    let mut event: Option<(Event, Option<String>, Option<i64>)> = None;
    let mut inside: Vec<String> = Vec::new();
    let mut found: Vec<(Event, Option<String>)> = Vec::new();
    for l in lines(text) {
        match l.name.as_str() {
            "BEGIN" => {
                inside.push(l.value.to_uppercase());
                if l.value.eq_ignore_ascii_case("VEVENT") {
                    event = Some((Event { reminder: -1, importance: 1, show_as: "busy".into(), tz: crate::util::local_zone(), ..Default::default() }, None, None));
                }
                continue;
            }
            "END" => {
                inside.pop();
                if l.value.eq_ignore_ascii_case("VEVENT") {
                    if let Some((mut e, key, length)) = event.take() {
                        if let Some(start) = wall(&e.start) {
                            if e.end.is_empty() || wall(&e.end).is_some_and(|x| x < start) {
                                let minutes = length.unwrap_or(if e.all_day { 1440 } else { 0 });
                                e.end = show(start + Duration::minutes(minutes), e.all_day);
                            }
                            if e.uid.is_empty() {
                                e.uid = crate::util::random_id();
                            }
                            found.push((e, key));
                        }
                    }
                }
                continue;
            }
            "METHOD" => cal.method = l.value.to_uppercase(),
            "X-WR-CALNAME" => cal.name = unescape(&l.value),
            _ => {}
        }
        let Some((e, key, length)) = &mut event else { continue };
        if inside.last().is_some_and(|b| b == "VALARM") {
            if l.name == "TRIGGER" && e.reminder < 0 {
                if let Some(m) = duration(&l.value) {
                    e.reminder = (-m).max(0);
                }
            }
            continue;
        }
        // Wall time in the event's own zone; UTC stamps are turned into the local zone.
        let time = |l: &Line| -> Option<(String, bool, String)> {
            let all_day = l.param("VALUE").eq_ignore_ascii_case("DATE") || l.value.len() == 8;
            let t = stamp(&l.value)?;
            if all_day {
                return Some((show(t, true), true, String::new()));
            }
            if l.value.ends_with('Z') {
                let local = crate::util::local_zone();
                return Some((show(zone(&local).from_utc_datetime(&t).naive_local(), false), false, local));
            }
            let tz = if l.param("TZID").is_empty() { crate::util::local_zone() } else { zone(l.param("TZID")).name().to_string() };
            Some((show(t, false), false, tz))
        };
        match l.name.as_str() {
            "UID" => e.uid = l.value.clone(),
            "SUMMARY" => e.title = unescape(&l.value),
            "LOCATION" => e.location = unescape(&l.value),
            "GEO" => if l.value.split(';').filter(|x| x.trim().parse::<f64>().is_ok()).count() == 2 { e.geo = l.value.replace(' ', ""); },
            "DESCRIPTION" => e.description = unescape(&l.value),
            "URL" => e.url = l.value.clone(),
            "DTSTART" => if let Some((t, all_day, tz)) = time(&l) {
                e.start = t;
                e.all_day = all_day;
                if !tz.is_empty() { e.tz = tz; }
            },
            "DTEND" => if let Some((t, all_day, tz)) = time(&l) {
                // An end in another zone than the start: the same moment, in the start's zone.
                e.end = if !all_day && tz != e.tz { wall(&t).map(|w| show(DateTime::from_timestamp_millis(moment(w, zone(&tz))).unwrap_or_default().with_timezone(&zone(&e.tz)).naive_local(), false)).unwrap_or(t) } else { t };
            },
            "DURATION" => *length = duration(&l.value),
            "RRULE" => e.rrule = l.value.clone(),
            "EXDATE" => for v in l.value.split(',') {
                let one = Line { name: String::new(), params: l.params.clone(), value: v.to_string() };
                if let Some((t, _, _)) = time(&one) { e.exdates.push(t); }
            },
            "RECURRENCE-ID" => *key = time(&l).map(|t| t.0),
            "STATUS" => e.cancelled = l.value.eq_ignore_ascii_case("CANCELLED"),
            "TRANSP" if l.value.eq_ignore_ascii_case("TRANSPARENT") => e.show_as = "free".into(),
            "X-MICROSOFT-CDO-BUSYSTATUS" => e.show_as = match l.value.to_uppercase().as_str() { "FREE" => "free", "TENTATIVE" => "tentative", "OOF" => "oof", _ => "busy" }.into(),
            "CLASS" => e.private = !l.value.eq_ignore_ascii_case("PUBLIC"),
            "PRIORITY" => e.importance = match l.value.parse::<i64>().unwrap_or(0) { 1..=4 => 2, 6..=9 => 0, _ => 1 },
            "SEQUENCE" => e.sequence = l.value.parse().unwrap_or(0),
            "CATEGORIES" => e.categories = l.value.split(',').map(|c| unescape(c.trim())).filter(|c| !c.is_empty()).collect(),
            "ORGANIZER" => {
                e.organizer = mailto(&l.value);
                e.organizer_name = l.param("CN").to_string();
            }
            "ATTENDEE" => e.attendees.push(Attendee {
                name: l.param("CN").to_string(),
                email: mailto(&l.value),
                status: if l.param("PARTSTAT").is_empty() { "NEEDS-ACTION".into() } else { l.param("PARTSTAT").to_uppercase() },
                optional: l.param("ROLE").eq_ignore_ascii_case("OPT-PARTICIPANT"),
            }),
            _ => {}
        }
    }
    // Changed occurrences go into the event they belong to.
    let (masters, changes): (Vec<_>, Vec<_>) = found.into_iter().partition(|f| f.1.is_none());
    cal.events = masters.into_iter().map(|f| f.0).collect();
    for (e, key) in changes {
        let key = key.unwrap_or_default();
        match cal.events.iter_mut().find(|m| m.uid == e.uid && !m.rrule.is_empty()) {
            Some(m) if e.cancelled => m.exdates.push(key),
            Some(m) => { m.overrides.insert(key, Box::new(e)); }
            None => cal.events.push(e),
        }
    }
    Ok(cal)
}

fn mailto(s: &str) -> String {
    if s.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("mailto:")) { s[7..].to_string() } else { s.to_string() }
}

fn time_line(name: &str, t: &str, e: &Event) -> String {
    let Some(w) = wall(t) else { return String::new() };
    if e.all_day {
        return fold(&format!("{name};VALUE=DATE:{}", w.format("%Y%m%d")));
    }
    let tz = zone(&e.tz);
    // Single events travel in UTC, which needs no zone table; repeated ones keep their zone.
    if e.rrule.is_empty() {
        let utc = DateTime::from_timestamp_millis(moment(w, tz)).unwrap_or_default();
        fold(&format!("{name}:{}", utc.format("%Y%m%dT%H%M%SZ")))
    } else {
        fold(&format!("{name};TZID={}:{}", tz.name(), w.format("%Y%m%dT%H%M%S")))
    }
}

/// A VTIMEZONE with the offsets of the years around the event.
fn zone_block(name: &str, year: i32) -> String {
    use chrono::Offset;
    let tz = zone(name);
    let mut out = format!("BEGIN:VTIMEZONE\r\nTZID:{}\r\n", tz.name());
    let offset = |t: NaiveDateTime| tz.offset_from_utc_datetime(&t).fix().local_minus_utc();
    let text = |s: i32| format!("{}{:02}{:02}", if s < 0 { '-' } else { '+' }, s.abs() / 3600, s.abs() / 60 % 60);
    let begin = NaiveDate::from_ymd_opt(year, 1, 1).unwrap_or_default().and_time(NaiveTime::MIN);
    let mut now = offset(begin);
    out.push_str(&format!("BEGIN:STANDARD\r\nDTSTART:{}\r\nTZOFFSETFROM:{1}\r\nTZOFFSETTO:{1}\r\nEND:STANDARD\r\n", begin.format("%Y%m%dT%H%M%S"), text(now)));
    for hour in 1..(24 * 366 * 3) {
        let t = begin + Duration::hours(hour);
        let next = offset(t);
        if next != now {
            let kind = if next > now { "DAYLIGHT" } else { "STANDARD" };
            out.push_str(&format!("BEGIN:{kind}\r\nDTSTART:{}\r\nTZOFFSETFROM:{}\r\nTZOFFSETTO:{}\r\nEND:{kind}\r\n", (t + Duration::seconds(now.into())).format("%Y%m%dT%H%M%S"), text(now), text(next)));
            now = next;
        }
    }
    out + "END:VTIMEZONE\r\n"
}

fn write_event(e: &Event, key: Option<(&str, &Event)>, out: &mut String) {
    let mut put = |s: String| out.push_str(&s);
    put("BEGIN:VEVENT\r\n".into());
    put(fold(&format!("UID:{}", e.uid)));
    put(format!("DTSTAMP:{}\r\n", chrono::Utc::now().format("%Y%m%dT%H%M%SZ")));
    if let Some((k, master)) = key {
        put(time_line("RECURRENCE-ID", k, master));
    }
    put(time_line("DTSTART", &e.start, e));
    put(time_line("DTEND", &e.end, e));
    put(fold(&format!("SUMMARY:{}", esc(&e.title))));
    for (name, value) in [("LOCATION", &e.location), ("DESCRIPTION", &e.description)] {
        if !value.is_empty() { put(fold(&format!("{name}:{}", esc(value)))); }
    }
    if !e.geo.is_empty() { put(format!("GEO:{}\r\n", e.geo)); }
    if !e.rrule.is_empty() { put(fold(&format!("RRULE:{}", e.rrule.trim_start_matches("RRULE:")))); }
    for x in &e.exdates { put(time_line("EXDATE", x, e)); }
    put(format!("SEQUENCE:{}\r\n", e.sequence));
    put(format!("STATUS:{}\r\n", if e.cancelled { "CANCELLED" } else if e.show_as == "tentative" { "TENTATIVE" } else { "CONFIRMED" }));
    put(format!("TRANSP:{}\r\n", if e.show_as == "free" { "TRANSPARENT" } else { "OPAQUE" }));
    put(format!("X-MICROSOFT-CDO-BUSYSTATUS:{}\r\n", match e.show_as.as_str() { "free" => "FREE", "tentative" => "TENTATIVE", "oof" => "OOF", _ => "BUSY" }));
    put(format!("CLASS:{}\r\n", if e.private { "PRIVATE" } else { "PUBLIC" }));
    if e.importance != 1 { put(format!("PRIORITY:{}\r\n", if e.importance > 1 { 1 } else { 9 })); }
    if !e.categories.is_empty() { put(fold(&format!("CATEGORIES:{}", e.categories.iter().map(|c| esc(c)).collect::<Vec<_>>().join(",")))); }
    if !e.organizer.is_empty() { put(fold(&format!("ORGANIZER;CN=\"{}\":mailto:{}", e.organizer_name.replace('"', "'"), e.organizer))); }
    for a in &e.attendees {
        let status = if a.status.is_empty() { "NEEDS-ACTION" } else { &a.status };
        put(fold(&format!("ATTENDEE;CN=\"{}\";ROLE={};PARTSTAT={status};RSVP=TRUE:mailto:{}", a.name.replace('"', "'"), if a.optional { "OPT-PARTICIPANT" } else { "REQ-PARTICIPANT" }, a.email)));
    }
    if e.reminder >= 0 {
        put(format!("BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT{}M\r\nEND:VALARM\r\n", e.reminder));
    }
    put("END:VEVENT\r\n".into());
}

pub fn write(events: &[Event], method: &str, name: &str) -> String {
    let mut out = String::from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//MyMailBox//1.0//EN\r\nCALSCALE:GREGORIAN\r\n");
    if !method.is_empty() { out.push_str(&format!("METHOD:{method}\r\n")); }
    if !name.is_empty() { out.push_str(&fold(&format!("X-WR-CALNAME:{}", esc(name)))); }
    let mut zones: BTreeMap<String, i32> = BTreeMap::new();
    for e in events.iter().filter(|e| !e.all_day && !e.rrule.is_empty()) {
        let year = wall(&e.start).map(|t| t.year()).unwrap_or(2020);
        zones.entry(zone(&e.tz).name().to_string()).and_modify(|y| *y = (*y).min(year)).or_insert(year);
    }
    for (z, year) in zones { out.push_str(&zone_block(&z, year)); }
    for e in events {
        write_event(e, None, &mut out);
        for (key, o) in &e.overrides {
            let mut o = (**o).clone();
            o.uid = e.uid.clone();
            o.rrule = String::new();
            write_event(&o, Some((key, e)), &mut out);
        }
    }
    out + "END:VCALENDAR\r\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(rule: &str, start: &str, n: usize) -> Vec<String> {
        starts(wall(start).unwrap(), rule, Tz::Asia__Seoul, wall("2040-01-01").unwrap()).into_iter().take(n).map(|t| show(t, false)).collect()
    }

    #[test]
    fn calendar_repetition_rules() {
        assert_eq!(at("FREQ=DAILY;INTERVAL=2;COUNT=3", "2026-12-30T09:00", 9), ["2026-12-30T09:00", "2027-01-01T09:00", "2027-01-03T09:00"]);
        assert_eq!(at("FREQ=WEEKLY;BYDAY=MO,WE", "2026-12-23T10:00", 3), ["2026-12-23T10:00", "2026-12-28T10:00", "2026-12-30T10:00"]);
        assert_eq!(at("FREQ=MONTHLY;BYDAY=-1FR", "2026-12-25T10:00", 3), ["2026-12-25T10:00", "2027-01-29T10:00", "2027-02-26T10:00"]);
        assert_eq!(at("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1", "2027-01-01T10:00", 3), ["2027-01-01T10:00", "2027-02-01T10:00", "2027-03-01T10:00"]);
        assert_eq!(at("FREQ=MONTHLY", "2027-01-31T10:00", 3), ["2027-01-31T10:00", "2027-03-31T10:00", "2027-05-31T10:00"]);
        assert_eq!(at("FREQ=YEARLY", "2024-02-29T10:00", 2), ["2024-02-29T10:00", "2028-02-29T10:00"]);
        assert_eq!(at("FREQ=DAILY;UNTIL=20270101T010000Z", "2026-12-31T10:00", 9).len(), 2);
        assert!(at("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "2026-01-01T10:00", 9).is_empty());
    }

    #[test]
    fn calendar_keeps_the_wall_clock_over_a_time_change() {
        let e = Event { start: "2026-03-01T10:00".into(), end: "2026-03-01T11:00".into(), tz: "America/New_York".into(), rrule: "FREQ=WEEKLY".into(), ..Default::default() };
        let o = occurrences(&e, 0, 1_775_000_000_000, Tz::UTC);
        let hours: Vec<i64> = o.iter().map(|x| x.start_ms / 3_600_000 % 24).collect();
        assert_eq!((hours[0], hours[2]), (15, 14));
        assert!(o.iter().all(|x| x.end_ms - x.start_ms == 3_600_000));
    }

    #[test]
    fn calendar_files_round_trip() {
        let mut e = Event {
            uid: "u1".into(), title: "주간 회의; 1, 2".into(), location: "3층".into(), geo: "37.5118;127.0592".into(), description: "줄1\n줄2".into(), start: "2026-12-21T10:00".into(), end: "2026-12-21T11:30".into(),
            tz: "Asia/Seoul".into(), rrule: "FREQ=WEEKLY;COUNT=5".into(), exdates: vec!["2026-12-28T10:00".into()], reminder: 15, show_as: "oof".into(), importance: 2, private: true,
            organizer: "a@b.c".into(), organizer_name: "김".into(), categories: vec!["업무".into()],
            attendees: vec![Attendee { name: "이, 둘".into(), email: "l@b.c".into(), status: "ACCEPTED".into(), optional: true }], ..Default::default()
        };
        let mut changed = e.clone();
        changed.rrule.clear();
        changed.exdates.clear();
        changed.start = "2027-01-05T14:00".into();
        changed.end = "2027-01-05T15:00".into();
        e.overrides.insert("2027-01-04T10:00".into(), Box::new(changed));
        let text = write(std::slice::from_ref(&e), "REQUEST", "내 일정");
        assert!(text.lines().all(|l| l.len() <= 75), "folded");
        let c = parse(&text).unwrap();
        assert_eq!((c.method.as_str(), c.name.as_str(), c.events.len()), ("REQUEST", "내 일정", 1));
        let mut back = c.events[0].clone();
        assert_eq!(moment(wall(&back.overrides["2027-01-04T10:00"].start).unwrap(), zone(&back.overrides["2027-01-04T10:00"].tz)), moment(wall("2027-01-05T14:00").unwrap(), Tz::Asia__Seoul));
        back.overrides = e.overrides.clone();
        assert_eq!(back, e);
        assert_eq!(occurrences(&e, 0, 4_000_000_000_000, Tz::Asia__Seoul).len(), 4);
    }

    #[test]
    fn calendar_reads_other_programs_files() {
        let c = parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;TZID=\"Eastern Standard Time\":20260701T090000\nDURATION:PT1H30M\nSUMMARY:x\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260815\nSUMMARY:광복절\nEND:VEVENT\nEND:VCALENDAR").unwrap();
        assert_eq!((c.events[0].tz.as_str(), c.events[0].end.as_str()), ("America/New_York", "2026-07-01T10:30"));
        assert_eq!((c.events[1].all_day, c.events[1].end.as_str()), (true, "2026-08-16"));
        assert!(parse("hello").is_err());
    }

    #[test]
    fn calendar_next_repeated_task() {
        assert_eq!(next_start("2026-12-23", "FREQ=WEEKLY", "2026-12-23"), "2026-12-30");
        assert_eq!(next_start("2026-12-23", "FREQ=DAILY;COUNT=1", "2026-12-23"), "");
    }
}
