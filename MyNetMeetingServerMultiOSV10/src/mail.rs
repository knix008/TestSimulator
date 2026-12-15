//! Mail the server sends by SMTP (settings smtp*): invitations with a calendar entry, registration
//! answers, reminders before scheduled meetings, password reset codes, "your recording is ready".
//! Security: "starttls" (port 587), "tls" (465) or "none" (25, a relay on the same network). It
//! signs in with AUTH PLAIN (or LOGIN when that is all the server offers). Each mail goes on a
//! thread of its own and is tried three times.

use crate::config::{now_ms, Config};
use base64::Engine;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

#[derive(Clone, Debug, Default)]
pub struct Mail {
    pub to: Vec<String>,
    pub subject: String,
    pub text: String,
    pub html: String,
    /// An iCalendar object to attach (an invitation's calendar entry).
    pub ics: String,
}

pub fn configured(cfg: &Config) -> bool {
    !cfg.smtp_host.trim().is_empty() && !cfg.smtp_from.trim().is_empty()
}

fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}

/// Base64 in lines of 76 characters (MIME bodies).
fn b64_lines(data: &[u8]) -> String {
    let all = b64(data);
    all.as_bytes().chunks(76).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("\r\n")
}

/// A header value in UTF-8 (RFC 2047) when it is not plain ASCII.
fn header_text(s: &str) -> String {
    if s.is_ascii() && !s.contains(['\r', '\n']) {
        s.to_string()
    } else {
        format!("=?UTF-8?B?{}?=", b64(s.replace(['\r', '\n'], " ").as_bytes()))
    }
}

/// The date as mail writes it (RFC 5322), in UTC.
pub fn rfc5322(ms: u64) -> String {
    let secs = ms / 1000;
    let days = secs / 86_400;
    let (y, m, d) = civil(days as i64);
    let wd = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][(days % 7) as usize];
    let mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][(m - 1) as usize];
    let r = secs % 86_400;
    format!("{wd}, {d:02} {mon} {y} {:02}:{:02}:{:02} +0000", r / 3600, (r % 3600) / 60, r % 60)
}

fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// The whole message (headers and MIME body) as it goes after DATA.
pub fn message(cfg: &Config, mail: &Mail) -> String {
    let boundary = format!("mymeet-{}", &crate::config::new_salt()[..16]);
    let domain = cfg.smtp_from.rsplit_once('@').map(|(_, d)| d.trim_end_matches('>').to_string()).unwrap_or_else(|| "mymeet.local".into());
    let from_name = header_text(&cfg.name);
    let from_addr = address_of(&cfg.smtp_from);
    let mut out = String::new();
    out.push_str(&format!("From: {from_name} <{from_addr}>\r\n"));
    out.push_str(&format!("To: {}\r\n", mail.to.join(", ")));
    out.push_str(&format!("Subject: {}\r\n", header_text(&mail.subject)));
    out.push_str(&format!("Date: {}\r\n", rfc5322(now_ms())));
    out.push_str(&format!("Message-ID: <{}@{domain}>\r\n", crate::config::new_salt()));
    out.push_str("MIME-Version: 1.0\r\n");
    out.push_str("Auto-Submitted: auto-generated\r\n");
    let alt = |b: &str| {
        let mut s = format!("Content-Type: multipart/alternative; boundary=\"{b}\"\r\n\r\n");
        s.push_str(&format!("--{b}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", b64_lines(mail.text.as_bytes())));
        if !mail.html.is_empty() {
            s.push_str(&format!("--{b}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", b64_lines(mail.html.as_bytes())));
        }
        s.push_str(&format!("--{b}--\r\n"));
        s
    };
    if mail.ics.is_empty() {
        out.push_str(&alt(&boundary));
    } else {
        let inner = format!("{boundary}-alt");
        out.push_str(&format!("Content-Type: multipart/mixed; boundary=\"{boundary}\"\r\n\r\n"));
        out.push_str(&format!("--{boundary}\r\n{}", alt(&inner)));
        out.push_str(&format!(
            "--{boundary}\r\nContent-Type: text/calendar; charset=utf-8; method=PUBLISH\r\nContent-Disposition: attachment; filename=\"meeting.ics\"\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n",
            b64_lines(mail.ics.as_bytes())
        ));
        out.push_str(&format!("--{boundary}--\r\n"));
    }
    out
}

/// The bare address of "Name <a@b>" or "a@b".
pub fn address_of(s: &str) -> String {
    match (s.find('<'), s.rfind('>')) {
        (Some(a), Some(b)) if b > a => s[a + 1..b].trim().to_string(),
        _ => s.trim().to_string(),
    }
}

struct Smtp {
    s: Box<dyn crate::outnet::Stream>,
    buf: Vec<u8>,
}

impl Smtp {
    fn reply(&mut self) -> Result<(u16, String), String> {
        let mut text = String::new();
        loop {
            while let Some(p) = self.buf.windows(2).position(|w| w == b"\r\n") {
                let line = String::from_utf8_lossy(&self.buf[..p]).to_string();
                self.buf.drain(..p + 2);
                let code: u16 = line.get(..3).and_then(|c| c.parse().ok()).ok_or_else(|| format!("mail.badAnswer: {line}"))?;
                text.push_str(line.get(4..).unwrap_or(""));
                text.push('\n');
                if line.as_bytes().get(3) != Some(&b'-') {
                    return Ok((code, text));
                }
            }
            let mut chunk = [0u8; 4096];
            match self.s.read(&mut chunk) {
                Ok(0) => return Err("mail.closed".into()),
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                Err(e) => return Err(format!("mail.read: {e}")),
            }
        }
    }

    fn cmd(&mut self, line: &str, want: &[u16]) -> Result<String, String> {
        self.s.write_all(format!("{line}\r\n").as_bytes()).and_then(|_| self.s.flush()).map_err(|e| format!("mail.send: {e}"))?;
        let (code, text) = self.reply()?;
        if !want.contains(&code) {
            let shown = if line.starts_with("AUTH") || !line.is_ascii() || line.len() > 60 && !line.starts_with("MAIL") { line.split(' ').next().unwrap_or("") } else { line };
            return Err(format!("mail.refused: {shown} → {code} {}", text.trim()));
        }
        Ok(text)
    }
}

/// Sends one mail now (blocking): Ok, or why not.
pub fn send(cfg: &Config, mail: &Mail) -> Result<(), String> {
    if !configured(cfg) {
        return Err("mail.off".into());
    }
    let to: Vec<String> = mail.to.iter().map(|t| address_of(t)).filter(|t| crate::accounts::valid_email(t)).collect();
    if to.is_empty() {
        return Err("mail.noRecipient".into());
    }
    let host = cfg.smtp_host.trim();
    let port = if cfg.smtp_port == 0 { match cfg.smtp_security.as_str() { "tls" => 465, "none" => 25, _ => 587 } } else { cfg.smtp_port };
    let me = crate::config::host_name().chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '.').collect::<String>();
    let me = if me.is_empty() { "mymeet".to_string() } else { me };
    if cfg.smtp_security == "starttls" {
        return send_starttls(cfg, host, port, &me, &to, mail);
    }
    let timeout = Duration::from_secs(30);
    let stream: Box<dyn crate::outnet::Stream> = if cfg.smtp_security == "tls" {
        crate::outnet::open(host, port, true, timeout).map_err(|e| format!("mail.connect: {e}"))?
    } else {
        let addr = (host, port).to_socket_addrs().map_err(|e| format!("mail.connect: {e}"))?.next().ok_or("mail.connect: no address")?;
        let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(|e| format!("mail.connect: {e}"))?;
        tcp.set_read_timeout(Some(timeout)).ok();
        tcp.set_write_timeout(Some(timeout)).ok();
        Box::new(crate::wait::Waiting(tcp))
    };
    let mut c = Smtp { s: stream, buf: Vec::new() };
    let (code, text) = c.reply()?;
    if code != 220 {
        return Err(format!("mail.refused: {code} {}", text.trim()));
    }
    let ehlo = c.cmd(&format!("EHLO {me}"), &[250])?;
    if !cfg.smtp_user.is_empty() {
        auth(&mut c, &ehlo, cfg)?;
    }
    deliver(&mut c, cfg, &to, mail)
}

/// STARTTLS needs the TCP stream itself to put TLS around: a fresh conversation that keeps it.
fn send_starttls(cfg: &Config, host: &str, port: u16, me: &str, to: &[String], mail: &Mail) -> Result<(), String> {
    let timeout = Duration::from_secs(30);
    let addr = (host, port).to_socket_addrs().map_err(|e| format!("mail.connect: {e}"))?.next().ok_or("mail.connect: no address")?;
    let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(|e| format!("mail.connect: {e}"))?;
    tcp.set_read_timeout(Some(timeout)).ok();
    tcp.set_write_timeout(Some(timeout)).ok();
    let raw = tcp.try_clone().map_err(|e| format!("mail.connect: {e}"))?;
    let mut c = Smtp { s: Box::new(crate::wait::Waiting(tcp)), buf: Vec::new() };
    let (code, text) = c.reply()?;
    if code != 220 {
        return Err(format!("mail.refused: {code} {}", text.trim()));
    }
    let ehlo = c.cmd(&format!("EHLO {me}"), &[250])?;
    if !ehlo.to_ascii_uppercase().contains("STARTTLS") {
        return Err("mail.noStartTls".into());
    }
    c.cmd("STARTTLS", &[220])?;
    let tls = crate::outnet::tls_wrap(raw, host).map_err(|e| format!("mail.tls: {e}"))?;
    let mut c = Smtp { s: tls, buf: Vec::new() };
    let ehlo = c.cmd(&format!("EHLO {me}"), &[250])?;
    if !cfg.smtp_user.is_empty() {
        auth(&mut c, &ehlo, cfg)?;
    }
    deliver(&mut c, cfg, to, mail)
}

fn auth(c: &mut Smtp, ehlo: &str, cfg: &Config) -> Result<(), String> {
    let caps = ehlo.to_ascii_uppercase();
    if caps.contains("PLAIN") || !caps.contains("LOGIN") {
        let token = b64(format!("\0{}\0{}", cfg.smtp_user, cfg.smtp_password).as_bytes());
        c.cmd(&format!("AUTH PLAIN {token}"), &[235]).map_err(|_| "mail.auth".to_string())?;
    } else {
        c.cmd("AUTH LOGIN", &[334])?;
        c.cmd(&b64(cfg.smtp_user.as_bytes()), &[334]).map_err(|_| "mail.auth".to_string())?;
        c.cmd(&b64(cfg.smtp_password.as_bytes()), &[235]).map_err(|_| "mail.auth".to_string())?;
    }
    Ok(())
}

fn deliver(c: &mut Smtp, cfg: &Config, to: &[String], mail: &Mail) -> Result<(), String> {
    c.cmd(&format!("MAIL FROM:<{}>", address_of(&cfg.smtp_from)), &[250])?;
    let mut accepted = 0;
    for t in to {
        if c.cmd(&format!("RCPT TO:<{t}>"), &[250, 251]).is_ok() {
            accepted += 1;
        }
    }
    if accepted == 0 {
        return Err("mail.noRecipient".into());
    }
    c.cmd("DATA", &[354])?;
    let body = message(cfg, &Mail { to: to.to_vec(), ..mail.clone() });
    // Dot-stuffing: a line that starts with "." gets another.
    let stuffed: String = body.split("\r\n").map(|l| if l.starts_with('.') { format!(".{l}") } else { l.to_string() }).collect::<Vec<_>>().join("\r\n");
    c.s.write_all(stuffed.as_bytes()).and_then(|_| c.s.write_all(b"\r\n.\r\n")).and_then(|_| c.s.flush()).map_err(|e| format!("mail.send: {e}"))?;
    let (code, text) = c.reply()?;
    if code != 250 {
        return Err(format!("mail.refused: DATA → {code} {}", text.trim()));
    }
    let _ = c.cmd("QUIT", &[221]);
    Ok(())
}

// ───────── what the mails say (English, then Korean)

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// A simple mail: a title, lines of text (both languages), a button to a link.
pub fn compose(to: Vec<String>, subject: &str, heading: &str, lines: &[String], link: Option<(&str, &str)>, server: &str) -> Mail {
    let mut text = format!("{heading}\n\n");
    for l in lines {
        text.push_str(l);
        text.push('\n');
    }
    if let Some((label, url)) = link {
        text.push_str(&format!("\n{label}: {url}\n"));
    }
    text.push_str(&format!("\n— {server}\n"));
    let mut html = format!(
        "<!DOCTYPE html><html><body style=\"font:15px system-ui,sans-serif;color:#1d2433;background:#f4f6fa;padding:24px\"><div style=\"max-width:560px;margin:auto;background:#fff;border-radius:12px;padding:24px 28px\"><h2 style=\"margin:0 0 14px;font-size:19px\">{}</h2>",
        html_escape(heading)
    );
    for l in lines {
        html.push_str(&format!("<p style=\"margin:6px 0\">{}</p>", html_escape(l)));
    }
    if let Some((label, url)) = link {
        html.push_str(&format!(
            "<p style=\"margin:20px 0 8px\"><a href=\"{u}\" style=\"background:#2d6cdf;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block\">{l}</a></p><p style=\"font-size:12px;color:#667\">{u}</p>",
            u = html_escape(url),
            l = html_escape(label)
        ));
    }
    html.push_str(&format!("<p style=\"font-size:12px;color:#889;margin-top:22px\">{}</p></div></body></html>", html_escape(server)));
    Mail { to, subject: subject.to_string(), text, html, ics: String::new() }
}

/// The time of a meeting as a mail says it: UTC, ISO-like (the calendar file has it exactly).
pub fn when(ms: u64) -> String {
    let secs = ms / 1000;
    let (y, m, d) = civil((secs / 86_400) as i64);
    let r = secs % 86_400;
    format!("{y}-{m:02}-{d:02} {:02}:{:02} UTC", r / 3600, (r % 3600) / 60)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// A small SMTP server (no TLS): it accepts every mail and keeps what came.
    pub fn fake_smtp(auth: bool) -> (u16, Arc<Mutex<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let got = Arc::new(Mutex::new(Vec::new()));
        let g = got.clone();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let g = g.clone();
                std::thread::spawn(move || serve(s, auth, g));
            }
        });
        (port, got)
    }

    pub fn serve(mut s: TcpStream, auth: bool, got: Arc<Mutex<Vec<String>>>) {
        let mut log = String::new();
        let _ = s.write_all(b"220 fake ESMTP\r\n");
        let mut buf = Vec::new();
        let mut data = false;
        let mut chunk = [0u8; 4096];
        loop {
            let Ok(n) = s.read(&mut chunk) else { return };
            if n == 0 {
                return;
            }
            buf.extend_from_slice(&chunk[..n]);
            if data {
                if let Some(p) = buf.windows(5).position(|w| w == b"\r\n.\r\n") {
                    log.push_str(&String::from_utf8_lossy(&buf[..p]));
                    buf.drain(..p + 5);
                    data = false;
                    got.lock().unwrap().push(std::mem::take(&mut log));
                    let _ = s.write_all(b"250 queued\r\n");
                }
                continue;
            }
            while let Some(p) = buf.windows(2).position(|w| w == b"\r\n") {
                let line = String::from_utf8_lossy(&buf[..p]).to_string();
                buf.drain(..p + 2);
                log.push_str(&format!("{line}\n"));
                let up = line.to_ascii_uppercase();
                let answer: &[u8] = if up.starts_with("EHLO") {
                    if auth { b"250-fake\r\n250 AUTH PLAIN LOGIN\r\n" } else { b"250 fake\r\n" }
                } else if up.starts_with("AUTH PLAIN") {
                    if line.ends_with(&b64(b"\0user\0secret")) { b"235 ok\r\n" } else { b"535 no\r\n" }
                } else if up.starts_with("DATA") {
                    data = true;
                    b"354 go on\r\n"
                } else if up.starts_with("QUIT") {
                    let _ = s.write_all(b"221 bye\r\n");
                    return;
                } else {
                    b"250 ok\r\n"
                };
                let _ = s.write_all(answer);
                if data {
                    break;
                }
            }
        }
    }

    #[test]
    fn a_mail_goes_by_smtp_with_auth_and_a_calendar_entry() {
        let (port, got) = fake_smtp(true);
        let mut cfg = Config {
            smtp_host: "127.0.0.1".into(),
            smtp_port: port,
            smtp_security: "none".into(),
            smtp_user: "user".into(),
            smtp_password: "secret".into(),
            smtp_from: "Meetings <meet@example.com>".into(),
            ..Config::default()
        };
        let mut m = compose(vec!["kim@example.com".into()], "회의 초대 · Invitation", "You are invited", &["Line .one".into(), ".dot first".into()], Some(("Join", "https://h:1/#123")), "Srv");
        m.ics = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".into();
        send(&cfg, &m).unwrap();
        let all = got.lock().unwrap().clone();
        assert_eq!(all.len(), 1);
        let t = &all[0];
        assert!(t.contains("MAIL FROM:<meet@example.com>") && t.contains("RCPT TO:<kim@example.com>"), "{t}");
        assert!(t.contains("Subject: =?UTF-8?B?"), "a Korean subject is encoded");
        assert!(t.contains("text/calendar") && t.contains("multipart/mixed"));
        cfg.smtp_password = "wrong".into();
        assert_eq!(send(&cfg, &m).unwrap_err(), "mail.auth");
        cfg.smtp_host.clear();
        assert_eq!(send(&cfg, &m).unwrap_err(), "mail.off");
    }

    #[test]
    fn dates_and_addresses() {
        assert_eq!(rfc5322(0), "Thu, 01 Jan 1970 00:00:00 +0000");
        assert_eq!(when(1_700_000_000_000), "2023-11-14 22:13 UTC");
        assert_eq!(address_of("Me <a@b.c>"), "a@b.c");
        assert_eq!(header_text("plain"), "plain");
    }
}
