//! Calendar sync: the meetings someone scheduled, as an iCalendar feed (RFC 5545) their calendar
//! program subscribes to (`GET /calendar/<key>.ics`). The key is made by the client and sent with
//! each `schedule`; whoever has the feed's address sees the titles, times and join links (never the
//! passcodes, which the server keeps only as salted hashes, nor the host keys).

use crate::hub::Scheduled;

/// A feed key: 16 to 64 letters, digits, '-' or '_'.
pub fn valid_key(key: &str) -> bool {
    (16..=64).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Text in a property value: backslash, semicolon, comma and line breaks escaped.
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c => out.push(c),
        }
    }
    out
}

/// Lines longer than 75 octets go on in lines that start with a space (never inside a character).
fn fold(line: &str) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in line.chars() {
        let n = c.len_utf8();
        if used + n > 75 {
            out.push_str("\r\n ");
            used = 1;
        }
        out.push(c);
        used += n;
    }
    out.push_str("\r\n");
    out
}

/// A UTC time as 20260102T030405Z.
pub fn stamp(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86400) as i64;
    let rem = secs % 86400;
    // Days since 1970-01-01 to a civil date (H. Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// The feed: one event per scheduled meeting (repeating ones with their rule; a personal room,
/// which has no time, is left out). `base` is the server's address for the join links.
pub fn feed(items: &[&Scheduled], base: &str, server: &str, now_ms: u64) -> String {
    let mut out = String::new();
    let mut line = |l: String| out.push_str(&fold(&l));
    line("BEGIN:VCALENDAR".into());
    line("VERSION:2.0".into());
    line("PRODID:-//MyNetMeetingServer//Calendar feed//EN".into());
    line("CALSCALE:GREGORIAN".into());
    line("METHOD:PUBLISH".into());
    line(format!("X-WR-CALNAME:{}", escape(server)));
    line("REFRESH-INTERVAL;VALUE=DURATION:PT15M".into());
    for m in items.iter().filter(|m| m.repeat != "always" && m.start > 0) {
        vevent(&mut line, m, base, now_ms);
    }
    line("END:VCALENDAR".into());
    out
}

/// The event's UID: the meeting ID's digits.
pub fn uid(code: &str) -> String {
    format!("{}@mynetmeeting", code.chars().filter(char::is_ascii_digit).collect::<String>())
}

/// One meeting as a calendar object of its own (a CalDAV resource: no METHOD).
pub fn object(m: &Scheduled, base: &str, now_ms: u64) -> String {
    let mut out = String::new();
    let mut line = |l: String| out.push_str(&fold(&l));
    line("BEGIN:VCALENDAR".into());
    line("VERSION:2.0".into());
    line("PRODID:-//MyNetMeetingServer//Calendar sync//EN".into());
    line("CALSCALE:GREGORIAN".into());
    vevent(&mut line, m, base, now_ms);
    line("END:VCALENDAR".into());
    out
}

fn vevent(line: &mut impl FnMut(String), m: &Scheduled, base: &str, now_ms: u64) {
    {
        let link = format!("{}/#{}", base.trim_end_matches('/'), m.code);
        line("BEGIN:VEVENT".into());
        line(format!("UID:{}", uid(&m.code)));
        line(format!("DTSTAMP:{}", stamp(now_ms)));
        line(format!("CREATED:{}", stamp(m.created_at)));
        line(format!("DTSTART:{}", stamp(m.start)));
        line(format!("DTEND:{}", stamp(m.start + m.minutes * 60_000)));
        match m.repeat.as_str() {
            "daily" => line("RRULE:FREQ=DAILY".into()),
            "weekly" => line("RRULE:FREQ=WEEKLY".into()),
            "monthly" => line("RRULE:FREQ=MONTHLY".into()),
            _ => {}
        }
        line(format!("SUMMARY:{}", escape(&m.title)));
        line(format!("LOCATION:{}", escape(&link)));
        line(format!("URL:{link}"));
        let pass = if m.passcode_hash.is_empty() { "" } else { "\nThe meeting has a passcode: see the invitation." };
        line(format!("DESCRIPTION:{}", escape(&format!("{}\nMeeting ID: {}\nJoin: {link}{pass}", m.title, m.code))));
        line("END:VEVENT".into());
    }
}

/// Days since 1970-01-01 of a civil date.
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * m + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// 20260102T030405 (or with Z) as seconds since 1970 read as UTC, and whether it said Z.
pub fn parse_stamp(s: &str) -> Option<(i64, bool)> {
    let s = s.trim();
    let n = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    if s.len() < 15 || s.as_bytes()[8] != b'T' {
        return None;
    }
    let secs = days_from_civil(n(0, 4)?, n(4, 6)?, n(6, 8)?) * 86_400 + n(9, 11)? * 3600 + n(11, 13)? * 60 + n(13, 15)?;
    Some((secs, s.ends_with('Z')))
}

/// Text of a property value with its escapes undone.
pub fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n' | 'N') => out.push('\n'),
                Some(x) => out.push(x),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Settings;

    fn item(code: &str, title: &str, start: u64, repeat: &str) -> Scheduled {
        Scheduled {
            code: code.into(),
            title: title.into(),
            passcode_salt: String::new(),
            passcode_hash: String::new(),
            host_key: "secret-host-key".into(),
            start,
            minutes: 45,
            repeat: repeat.into(),
            settings: Settings::default(),
            created_at: start,
            owner: "Ann".into(),
            calendar: "k".repeat(20),
            account: String::new(),
            invitees: Vec::new(),
        }
    }

    #[test]
    fn a_feed_of_the_scheduled_meetings() {
        assert_eq!(stamp(0), "19700101T000000Z");
        assert_eq!(stamp(1_767_323_045_000), "20260102T030405Z");
        let a = item("123-4567-890", "Plan, review; and more", 1_767_323_045_000, "weekly");
        let b = item("234-5678-901", "Room", 1_767_323_045_000, "always");
        let text = feed(&[&a, &b], "https://meet.example:47800/", "Test server", 1_767_323_045_000);
        assert!(text.starts_with("BEGIN:VCALENDAR\r\n") && text.ends_with("END:VCALENDAR\r\n"));
        assert_eq!(text.matches("BEGIN:VEVENT").count(), 1, "a personal room has no time");
        assert!(text.contains("DTSTART:20260102T030405Z\r\n"));
        assert!(text.contains("DTEND:20260102T034905Z\r\n"));
        assert!(text.contains("RRULE:FREQ=WEEKLY\r\n"));
        assert!(text.contains("SUMMARY:Plan\\, review\\; and more\r\n"));
        assert!(text.contains("URL:https://meet.example:47800/#123-4567-890\r\n"));
        assert!(!text.contains("secret-host-key"));
        assert!(text.split("\r\n").all(|l| l.len() <= 75), "folded lines");
        assert!(valid_key("abcdefgh12345678") && !valid_key("short") && !valid_key("bad key with spaces!"));
    }
}
