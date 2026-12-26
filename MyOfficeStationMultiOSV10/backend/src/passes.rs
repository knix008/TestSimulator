//! Passes as QR codes: a signed text that says whose it is and until when. Nothing of it is stored:
//! the signature is checked with this server's key, and what it opens are the doors of its owner.
use crate::db::{self, Db};
use crate::zones::{open_now, t};
use crate::{fail, local_time, now, params, Fail, Station};
use net::vault::Vault;
use push::own;
use serde_json::{json, Value};
use terminal::words as push;

const HEAD: &str = "MOS1";
/// White modules around the code, as readers need them.
const QUIET: i32 = 4;

/// `who`: the number of a person, or "v12" for visit 12.
fn text(v: &Vault, who: &str, until: i64) -> String { let body = format!("{HEAD}.{who}.{until}"); format!("{body}.{}", v.sign(&body)) }
fn read(v: &Vault, pass: &str) -> Option<String> {
    let (body, sign) = pass.trim().rsplit_once('.')?;
    let p: Vec<&str> = body.split('.').collect();
    (p.len() == 3 && p[0] == HEAD && crate::secret::same(&v.sign(body), sign) && p[2].parse::<i64>().is_ok_and(|u| u >= now() / 1000)).then(|| p[1].to_string())
}
fn code(text: &str) -> Result<qrcodegen::QrCode, Fail> { qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium).map_err(|e| Fail(500, e.to_string())) }
fn svg(q: &qrcodegen::QrCode) -> String {
    let n = q.size() + 2 * QUIET;
    let path: String = (0..q.size()).flat_map(|y| (0..q.size()).map(move |x| (x, y))).filter(|(x, y)| q.get_module(*x, *y)).map(|(x, y)| format!("M{},{}h1v1h-1z", x + QUIET, y + QUIET)).collect();
    format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" shape-rendering="crispEdges"><path fill="#fff" d="M0,0h{n}v{n}h-{n}z"/><path fill="#000" d="{path}"/></svg>"##)
}
/// The same as a picture for mails: PNG, one bit for each point.
fn png(q: &qrcodegen::QrCode) -> Vec<u8> {
    use std::io::Write;
    const EACH: i32 = 8;
    let side = (q.size() + 2 * QUIET) * EACH;
    let mut raw = vec![];
    for y in 0..side {
        raw.push(0);
        for b in 0..(side as usize).div_ceil(8) as i32 {
            raw.push((0..8).fold(0u8, |a, i| { let x = b * 8 + i; a << 1 | u8::from(x >= side || !q.get_module(x / EACH - QUIET, y / EACH - QUIET)) }));
        }
    }
    let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::default());
    let _ = z.write_all(&raw);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut part = |kind: &[u8], data: &[u8]| {
        out.extend((data.len() as u32).to_be_bytes());
        let mut c = flate2::Crc::new();
        c.update(kind);
        c.update(data);
        out.extend([kind, data].concat());
        out.extend(c.sum().to_be_bytes());
    };
    part(b"IHDR", &[&(side as u32).to_be_bytes()[..], &(side as u32).to_be_bytes()[..], &[1, 0, 0, 0, 0]].concat());
    part(b"IDAT", &z.finish().unwrap_or_default());
    part(b"IEND", &[]);
    out
}
fn seconds(at: &str) -> i64 { chrono::NaiveDateTime::parse_from_str(at, "%Y-%m-%d %H:%M").ok().and_then(|d| d.and_local_timezone(chrono::Local).latest()).map_or(0, |d| d.timestamp()) }

impl Station {
    /// { minutes } for people, up to a day; a visit's pass lasts as long as the visit. With { mail }
    /// it is sent there as well.
    pub(crate) fn pass(&self, kind: &str, id: i64, b: &Value, who: &str) -> Result<Value, Fail> {
        let (owner, name, until) = self.work(|c| {
            if kind == "visitors" {
                let v = db::row(c, "SELECT name, ends, state FROM visitors WHERE id = ?1", [id])?.ok_or(Fail(404, "missing".into()))?;
                if !["expected", "in"].contains(&t(&v, "state")) || t(&v, "ends") < &local_time()[..16] { return fail(409, "visitor-over") }
                return Ok((format!("v{id}"), t(&v, "name").to_string(), seconds(t(&v, "ends"))));
            }
            let p = db::row(c, "SELECT pin, name FROM people WHERE id = ?1 AND active = 1", [id])?.ok_or(Fail(404, "missing".into()))?;
            Ok((t(&p, "pin").into(), t(&p, "name").into(), now() / 1000 + b["minutes"].as_i64().unwrap_or(10).clamp(1, 1440) * 60))
        })?;
        let text = text(&self.vault, &owner, until);
        let q = code(&text)?;
        let end = chrono::DateTime::from_timestamp(until, 0).map(|d| d.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M").to_string()).unwrap_or_default();
        let to = t(b, "mail");
        if !to.is_empty() { self.send_mail(to, t(b, "subject"), t(b, "body"), vec![("pass.png".into(), "image/png", png(&q))])? }
        self.work(|c| self.note(c, who, "pass-made", &format!("{name} ~ {end}")))?;
        Ok(json!({ "text": text, "svg": svg(&q), "until": end, "name": name }))
    }
    /// A short-lived pass for trying things out.
    pub(crate) fn pass_for(&self, pin: &str) -> String { text(&self.vault, pin, now() / 1000 + 60) }

    /// Whose pass this is and whether it opens here now: the event, and the person's number. A
    /// visitor who is expected at this time arrives with it, without anybody at the desk.
    pub(crate) fn pass_shown(&self, c: &Db, sn: &str, number: i64, pass: &str, floor: i64) -> Result<(i64, String), Fail> {
        let Some(who) = read(&self.vault, pass) else { return Ok((own::BAD_PASS, String::new())) };
        let pin = match who.strip_prefix('v').and_then(|v| v.parse::<i64>().ok()) {
            None => who,
            Some(id) => {
                let get = || db::row(c, "SELECT pin, state, starts, ends FROM visitors WHERE id = ?1", [id]);
                let Some(mut v) = get()? else { return Ok((own::BAD_PASS, String::new())) };
                let n = local_time();
                if t(&v, "ends") < &n[..16] { return Ok((29, t(&v, "pin").into())) }
                if t(&v, "state") == "expected" {
                    if t(&v, "starts") > &n[..16] { return Ok((29, String::new())) }
                    self.visitor_move(c, id, "arrive", "QR")?;
                    v = get()?.unwrap_or_default();
                }
                if t(&v, "state") != "in" { return Ok((own::BAD_PASS, String::new())) }
                t(&v, "pin").into()
            }
        };
        let event = self.allowed(c, sn, number, &pin)?;
        Ok((if event == 0 { self.judge(c, sn, number, &pin, &["qr"], floor)? } else { event }, pin))
    }
    /// What a terminal finds out by itself for faces and cards: person, days, groups and times.
    fn allowed(&self, c: &Db, sn: &str, number: i64, pin: &str) -> Result<i64, Fail> {
        let Some(p) = db::row(c, "SELECT id, starts, ends FROM people WHERE pin = ?1 AND active = 1", [pin])? else { return Ok(27) };
        let today = &local_time()[..10];
        if (!t(&p, "starts").is_empty() && today < t(&p, "starts")) || (!t(&p, "ends").is_empty() && today > t(&p, "ends")) { return Ok(29) }
        let may = db::rows(c, "SELECT s.days FROM person_groups g JOIN group_doors d ON d.grp = g.grp JOIN doors o ON o.id = d.door JOIN schedules s ON s.id = d.schedule WHERE g.person = ?1 AND o.sn = ?2 AND o.number = ?3", params![p["id"].as_i64(), sn, number])?;
        Ok(if may.is_empty() { 23 } else if may.iter().any(|s| open_now(t(s, "days"))) { 0 } else { 22 })
    }
}

#[cfg(test)]
#[test]
fn passes_cannot_be_made_or_stretched_elsewhere() {
    let d = tempfile::tempdir().unwrap();
    let (a, b) = (Vault::open(&d.path().join("a")).unwrap(), Vault::open(&d.path().join("b")).unwrap());
    let until = now() / 1000 + 60;
    let p = text(&a, "1001", until);
    assert_eq!(read(&a, &p).as_deref(), Some("1001"));
    assert_eq!((read(&b, &p), read(&a, &p.replace("1001", "1002")), read(&a, &p.replace(&until.to_string(), &(until + 9).to_string())), read(&a, &text(&a, "1001", until - 61)), read(&a, "")), (None, None, None, None, None));
    let q = code(&p).unwrap();
    assert!(svg(&q).starts_with("<svg") && png(&q).len() > 300);
}
