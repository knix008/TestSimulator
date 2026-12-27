//! The words of the Push protocol: how terminals and server write to each other over HTTP.
//! Two kinds of firmware speak it: access control ("acc") and time attendance ("att").
//!
//! Confirmed from published material: paths, option names, the fields of rtlog and rtstate, the token's
//! parts, and the attendance commands. Marked with TO CONFIRM: known only second hand; to be
//! checked with a real terminal or the maker's document before use on real doors.
use crate::md5;
use std::collections::BTreeMap;

pub type Fields = BTreeMap<String, String>;

/// Values must not carry separators: a name with a line break would become a command of its own.
pub fn safe(v: &str) -> String {
    v.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().to_string()
}
pub fn serial_ok(sn: &str) -> bool {
    (1..=40).contains(&sn.len()) && sn.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
pub fn pin_ok(pin: &str) -> bool {
    (1..=9).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit()) && !pin.starts_with('0')
}

/// "a=1<sep>b=2"; names in lower case and without the leading "~".
pub fn fields(line: &str, sep: char) -> Fields {
    line.split(sep).filter_map(|p| p.split_once('=')).map(|(k, v)| (k.trim().trim_start_matches('~').to_ascii_lowercase(), v.trim().to_string())).collect()
}
/// The records of a body, one a line. A line may begin with its table's name ("user uid=…").
pub fn records(body: &str) -> Vec<Fields> {
    body.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| {
            let first = l.split('\t').next().unwrap_or("");
            let start = first.split_once('=').and_then(|(k, _)| k.rfind(' ')).map_or(0, |i| i + 1);
            fields(&l[start..], '\t')
        })
        .collect()
}

/// The order of the parts is TO CONFIRM (the published text only names them in this order).
pub fn token(registry: &str, sn: &str, session: &str) -> String {
    md5(&format!("{registry}{sn}{session}"))
}

pub fn registry_options(code: &str, session: &str) -> String {
    format!("registry=ok\nRegistryCode={code}\n{}", push_options(session))
}
pub fn push_options(session: &str) -> String {
    format!("ServerVersion=1.0.0\nServerName=MyOfficeStation\nPushProtVer=3.1.2\nErrorDelay=30\nRequestDelay=2\nTransTimes=00:00;12:00\nTransInterval=1\nTransTables=User Transaction\nRealtime=1\nSessionID={session}\nTimeoutSec=10\n")
}
/// Asks the terminal to let the server have the last word at each entry ("background verification").
/// Zones, interlocks and lifts need it, as they reach across terminals. TO CONFIRM.
pub fn ask_first(on: bool) -> String {
    format!("SET OPTIONS AutoServerMode={}", u8::from(on))
}
/// A pass (the text of a QR code) is only known to the server: whose it was comes back with the yes.
/// Of our own terminals; how the makers' ones send such a text is TO CONFIRM.
pub fn welcome(pin: &str) -> String { format!("AUTH=SUCCESS\r\npin={pin}\r\n") }
/// The answer to such a question: a refusal names the event it becomes. TO CONFIRM.
pub fn verdict(event: i64) -> String {
    if event == 0 { "AUTH=SUCCESS\r\n".into() } else { format!("AUTH=FAILED\r\nevent={event}\r\n") }
}
pub fn attendance_options(sn: &str, hours: i32) -> String {
    format!("GET OPTION FROM: {sn}\nATTLOGStamp=None\nOPERLOGStamp=9999\nATTPHOTOStamp=9999\nErrorDelay=30\nDelay=2\nTransTimes=00:00;12:00\nTransInterval=1\nTransFlag=TransData AttLog\nTimeZone={hours}\nRealtime=1\nEncrypt=None\n")
}

/// Seconds as terminals count them: every month has 31 days. TO CONFIRM.
pub fn terminal_seconds(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64) -> i64 {
    ((y - 2000) * 12 * 31 + (mo - 1) * 31 + d - 1) * 86_400 + h * 3600 + mi * 60 + s
}

/// The state of a door from an rtstate record: (sensor 0 none 1 closed 2 open, alarm bits).
pub fn door_state(f: &Fields, door: u32) -> (u8, u8) {
    let byte = |k: &str, i: usize| f.get(k).and_then(|v| v.get(i * 2..i * 2 + 2)).and_then(|h| u8::from_str_radix(h, 16).ok()).unwrap_or(0);
    let n = (door.max(1) - 1) as usize;
    (byte("sensor", n / 4) >> (n % 4 * 2) & 3, byte("alarm", n))
}

/// One range of a day as one number: 08:00-18:00 → 800 and 1800. TO CONFIRM.
pub fn range(from: &str, to: &str) -> u32 {
    let n = |t: &str| t.split_once(':').map_or(0, |(h, m)| h.parse::<u32>().unwrap_or(0) * 100 + m.parse::<u32>().unwrap_or(0));
    n(from) << 16 | n(to)
}
pub const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// `days`: Sunday first, up to three ranges each. TO CONFIRM.
pub fn timezone(id: i64, days: &[Vec<(String, String)>]) -> String {
    let mut out = format!("DATA UPDATE timezone TimezoneId={id}");
    for (d, name) in DAYS.iter().enumerate() {
        for i in 0..3 {
            let v = days.get(d).and_then(|r| r.get(i)).map_or(0, |(a, b)| range(a, b));
            out += &format!("\t{name}Time{}={v}", i + 1);
        }
    }
    out
}

pub struct Person {
    pub pin: String,
    pub name: String,
    pub card: String,
    pub password: String,
    /// "YYYYMMDD" or "0".
    pub start: String,
    pub end: String,
}
pub fn user(kind: &str, p: &Person) -> String {
    let (pin, name, card, pw) = (safe(&p.pin), safe(&p.name), safe(&p.card), safe(&p.password));
    match kind {
        "att" => format!("DATA UPDATE USERINFO PIN={pin}\tName={name}\tPri=0\tPasswd={pw}\tCard={card}\tGrp=1"),
        _ => format!("DATA UPDATE user CardNo={card}\tPin={pin}\tPassword={pw}\tGroup=0\tStartTime={}\tEndTime={}\tName={name}\tPrivilege=0", p.start, p.end),
    }
}
/// A face photo (JPEG in Base64); type 9 is a face in visible light. TO CONFIRM for "acc".
pub fn photo(kind: &str, pin: &str, base64: &str) -> String {
    match kind {
        "att" => format!("DATA UPDATE BIOPHOTO PIN={pin}\tType=9\tSize={}\tContent={base64}", base64.len()),
        _ => format!("DATA UPDATE biophoto PIN={pin}\tType=9\tSize={}\tContent={base64}", base64.len()),
    }
}
/// The numbers of a face as text: 32 bits each, the low byte first, in Base64. Only our own
/// terminals know them; they mean nothing to other makers' ones.
pub fn print_text(p: &[f32]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(p.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>())
}
pub fn print_of(text: &str) -> Option<Vec<f32>> {
    use base64::Engine;
    let b = base64::engine::general_purpose::STANDARD.decode(text).ok().filter(|b| !b.is_empty() && b.len() % 4 == 0 && b.len() <= 8192)?;
    let p: Vec<f32> = b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    p.iter().all(|v| v.is_finite()).then_some(p)
}
pub fn face_print(pin: &str, text: &str) -> String { format!("DATA UPDATE faceprint PIN={pin}\tSize={}\tContent={text}", text.len()) }
pub fn authorize(pin: &str, timezone: i64, doors: u32) -> String {
    format!("DATA UPDATE userauthorize Pin={pin}\tAuthorizeTimezoneId={timezone}\tAuthorizeDoorId={doors}")
}
pub fn delete_user(kind: &str, pin: &str) -> Vec<String> {
    match kind {
        "att" => vec![format!("DATA DELETE USERINFO PIN={pin}")],
        _ => ["userauthorize Pin", "biophoto PIN", "user Pin"].iter().map(|t| format!("DATA DELETE {t}={pin}")).collect(),
    }
}
/// Opens a door for some seconds. TO CONFIRM for "acc": what, door, lock, seconds, as hexadecimal bytes.
pub fn open_door(kind: &str, door: u32, seconds: u32) -> String {
    if kind == "att" { "AC_UNLOCK".into() } else { format!("CONTROL DEVICE 01{door:02X}01{:02X}", seconds.clamp(1, 254)) }
}
/// The door stays open until it is told otherwise. TO CONFIRM: 255 stands for ever, 0 for the end.
pub fn hold_open(door: u32, on: bool) -> String {
    format!("CONTROL DEVICE 01{door:02X}01{}", if on { "FF" } else { "00" })
}
/// TO CONFIRM.
pub fn quiet(door: u32) -> String {
    format!("CONTROL DEVICE 02{door:02X}0000")
}
/// TO CONFIRM for "acc".
pub fn reboot(kind: &str) -> String {
    if kind == "att" { "REBOOT".into() } else { "CONTROL DEVICE 03000000".into() }
}

/// What a verification used. Terminals with the newer style send 16 binary digits.
pub fn method(v: &str) -> Vec<&'static str> {
    if v.len() >= 12 && v.bytes().all(|b| b == b'0' || b == b'1') {
        let n = u32::from_str_radix(v, 2).unwrap_or(0);
        return [(1, "face"), (2, "palm"), (4, "finger"), (9, "password"), (10, "id"), (11, "card")].into_iter().filter(|(b, _)| n >> b & 1 == 1).map(|x| x.1).collect();
    }
    match v.parse::<u32>() {
        Ok(1) => vec!["finger"],
        Ok(2) => vec!["id"],
        Ok(3) => vec!["password"],
        Ok(4) => vec!["card"],
        Ok(15) => vec!["face"],
        Ok(25) => vec!["palm"],
        // Our own number for the text of a QR code.
        Ok(900) => vec!["qr"],
        _ => vec![],
    }
}

/// Events that this program makes itself.
pub mod own {
    pub const FULL: i64 = 900;
    /// Recognized, but did not turn their head: from our own face terminal.
    pub const NOT_ALIVE: i64 = 901;
    pub const LOCKED: i64 = 903;
    pub const BAD_PASS: i64 = 904;
    pub const ARMED: i64 = 905;
    pub const FIRE: i64 = 910;
    pub const TWICE: i64 = 911;
    pub const OVERSTAY: i64 = 912;
    pub const LOST_CARD: i64 = 913;
    pub const INTRUSION: i64 = 914;
    pub const OTHER_ALARM: i64 = 915;
    pub const FIRE_OVER: i64 = 920;
    pub const DRILL: i64 = 921;
    pub const DRILL_OVER: i64 = 922;
    pub const LOCK_ON: i64 = 923;
    pub const LOCK_OFF: i64 = 924;
    pub const GUARD_ON: i64 = 925;
    pub const GUARD_OFF: i64 = 926;
    pub const VISITOR_IN: i64 = 930;
    pub const VISITOR_OUT: i64 = 931;
    /// Not refused and not let in yet: a second person, or another way of showing who one is.
    pub const NEXT_PERSON: i64 = 940;
    pub const NEXT_WAY: i64 = 941;
    pub const OTHER_SYSTEM: i64 = 950;
}

/// How an event counts. The codes are TO CONFIRM; unknown ones are shown with their number.
pub fn class(event: i64) -> &'static str {
    match event {
        0..=5 | 14..=19 => "granted",
        20..=27 | 29..=36 | 38 | 41..=48 => "denied",
        28 | 37 | 100..=199 => "alarm",
        // Of our own, never from a terminal's maker: see `own`.
        900..=909 => "denied",
        910..=919 => "alarm",
        _ => "info",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_cannot_carry_commands() {
        let p = Person { pin: "7".into(), name: "A\nC:9:REBOOT\tPin=1".into(), card: String::new(), password: String::new(), start: "0".into(), end: "0".into() };
        let c = user("acc", &p);
        assert!(!c.contains('\n'));
        assert_eq!(c.matches("\tPin=").count(), 1);
    }

    #[test]
    fn records_with_and_without_a_table_name() {
        let r = records("time=2026-12-26 09:00:00\tpin=7\tevent=0\r\nuser uid=1\tpin=8\tname=Kim Lee\r\n");
        assert_eq!(r[0]["time"], "2026-12-26 09:00:00");
        assert_eq!((r[1]["uid"].as_str(), r[1]["name"].as_str()), ("1", "Kim Lee"));
    }

    #[test]
    fn verification_bits() {
        assert_eq!(method("0000101000000011"), ["face", "password", "card"]);
        assert_eq!(method("15"), ["face"]);
    }

    #[test]
    fn door_bits() {
        let f = fields("sensor=0900\talarm=0010000000000000", '\t');
        assert_eq!(door_state(&f, 1), (1, 0));
        assert_eq!(door_state(&f, 2), (2, 16));
    }

    #[test]
    fn ranges() {
        assert_eq!(range("08:30", "18:00"), 830 << 16 | 1800);
        assert!(timezone(2, &[vec![], vec![("09:00".into(), "18:00".into())]]).contains("MonTime1=58984200\t"));
    }
}
