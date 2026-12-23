//! A small mail provider in memory for the tests: IMAP (with IDLE, MOVE, UIDPLUS), POP3 and SMTP on
//! ports of this computer, and a CalDAV / CardDAV folder over HTTP. What is sent over SMTP to
//! a user of this server arrives in that user's INBOX.
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

#[derive(Clone, Debug, Default)]
pub struct Mail {
    pub uid: u32,
    pub flags: Vec<String>,
    pub raw: Vec<u8>,
}

#[derive(Default, Debug)]
pub struct Folder {
    pub mails: Vec<Mail>,
    pub next: u32,
    pub validity: u32,
    pub special: String,
}

#[derive(Default)]
pub struct State {
    /// "user/folder" → folder
    pub folders: BTreeMap<String, Folder>,
    pub users: BTreeMap<String, String>,
    /// Every message SMTP took: sender, recipients, text.
    pub sent: Vec<(String, Vec<String>, Vec<u8>)>,
    /// Commands seen (to check what a client really does).
    pub log: Vec<String>,
    /// DAV: path → (version, text)
    pub dav: BTreeMap<String, (u32, String)>,
    pub refuse_smtp: bool,
    /// Capabilities taken away for a test ("MOVE", "UIDPLUS", "IDLE").
    pub without: Vec<String>,
}

pub struct Server {
    pub state: Arc<Mutex<State>>,
    pub imap: u16,
    pub smtp: u16,
    pub pop3: u16,
    pub http: u16,
}

fn listen(state: &Arc<Mutex<State>>, port: u16, run: fn(TcpStream, Arc<Mutex<State>>) -> std::io::Result<()>) -> u16 {
    let l = TcpListener::bind(("127.0.0.1", port)).expect("a free port");
    let port = l.local_addr().unwrap().port();
    let state = state.clone();
    std::thread::spawn(move || {
        for c in l.incoming().flatten() {
            let s = state.clone();
            let _ = c.set_nodelay(true);
            std::thread::spawn(move || { let _ = run(c, s); });
        }
    });
    port
}

impl Default for Server {
    fn default() -> Self { Self::start([0; 4]) }
}

impl Server {
    /// Ports for IMAP, SMTP, POP3 and HTTP; 0: any free one.
    pub fn start(ports: [u16; 4]) -> Server {
        let state = Arc::new(Mutex::new(State::default()));
        Server { imap: listen(&state, ports[0], imap), smtp: listen(&state, ports[1], smtp), pop3: listen(&state, ports[2], pop3), http: listen(&state, ports[3], http), state }
    }
    pub fn lock(&self) -> MutexGuard<'_, State> { self.state.lock().unwrap() }
    pub fn user(&self, email: &str, password: &str) {
        let mut s = self.lock();
        s.users.insert(email.into(), password.into());
        for (f, special) in [("INBOX", ""), ("Sent", "\\Sent"), ("Drafts", "\\Drafts"), ("Trash", "\\Trash"), ("Junk", "\\Junk"), ("&vPStAA-", ""), ("Work", "")] {
            s.folders.insert(format!("{email}/{f}"), Folder { next: 1, validity: 7, special: special.into(), ..Default::default() });
        }
    }
    pub fn deliver(&self, user: &str, folder: &str, raw: &str) -> u32 {
        put(&mut self.lock(), &format!("{user}/{folder}"), vec![], raw.replace("\r\n", "\n").replace('\n', "\r\n").into_bytes())
    }
    pub fn mails(&self, user: &str, folder: &str) -> Vec<Mail> {
        self.lock().folders.get(&format!("{user}/{folder}")).map(|f| f.mails.clone()).unwrap_or_default()
    }
}

fn put(s: &mut State, path: &str, flags: Vec<String>, raw: Vec<u8>) -> u32 {
    let Some(f) = s.folders.get_mut(path) else { return 0 };
    let uid = f.next;
    f.next += 1;
    f.mails.push(Mail { uid, flags, raw });
    uid
}

fn unb64(s: &str) -> String {
    use base64::Engine;
    String::from_utf8_lossy(&base64::engine::general_purpose::STANDARD.decode(s.trim()).unwrap_or_default()).into_owned()
}

fn line(r: &mut BufReader<TcpStream>) -> std::io::Result<Option<String>> {
    let mut b = Vec::new();
    if r.read_until(b'\n', &mut b)? == 0 { return Ok(None); }
    Ok(Some(String::from_utf8_lossy(&b).trim_end_matches(['\r', '\n']).to_string()))
}

fn args(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut it = s.chars().peekable();
    while let Some(&c) = it.peek() {
        if c == ' ' { it.next(); continue; }
        let mut w = String::new();
        if c == '"' {
            it.next();
            while let Some(c) = it.next() { match c { '\\' => w.extend(it.next()), '"' => break, c => w.push(c) } }
        } else if c == '(' {
            let mut depth = 0;
            for c in it.by_ref() { w.push(c); if c == '(' { depth += 1 } if c == ')' { depth -= 1; if depth == 0 { break; } } }
        } else { while let Some(&c) = it.peek() { if c == ' ' { break; } w.push(c); it.next(); } }
        out.push(w);
    }
    out
}

fn in_set(set: &str, uid: u32, last: u32) -> bool {
    set.split(',').any(|p| { let n = |s: &str| if s == "*" { last } else { s.parse().unwrap_or(0) }; match p.split_once(':') { Some((a, b)) => { let (a, b) = (n(a), n(b)); (a.min(b)..=a.max(b)).contains(&uid) } None => n(p) == uid } })
}

fn header<'a>(raw: &'a [u8], name: &str) -> Option<&'a str> {
    let text = std::str::from_utf8(raw).ok()?;
    text.split("\r\n\r\n").next()?.lines().find(|l| l.to_lowercase().starts_with(&format!("{}:", name.to_lowercase()))).map(|l| l.split_once(':').unwrap().1.trim())
}

fn imap(c: TcpStream, state: Arc<Mutex<State>>) -> std::io::Result<()> {
    let mut w = c.try_clone()?;
    let mut r = BufReader::new(c);
    write!(w, "* OK ready\r\n")?;
    let (mut user, mut open) = (String::new(), String::new());
    while let Some(l) = line(&mut r)? {
        let (tag, rest) = l.split_once(' ').unwrap_or((&l, ""));
        let (cmd, rest) = rest.split_once(' ').unwrap_or((rest, ""));
        let (mut cmd, mut rest) = (cmd.to_uppercase(), rest.to_string());
        if cmd == "UID" { let (a, b) = rest.split_once(' ').unwrap_or((&rest, "")); cmd = format!("UID {}", a.to_uppercase()); rest = b.to_string(); }
        if cmd != "LOGIN" { state.lock().unwrap().log.push(format!("{cmd} {rest}")); }
        let a = args(&rest);
        let without = state.lock().unwrap().without.clone();
        let ok = |w: &mut TcpStream| write!(w, "{tag} OK done\r\n");
        match cmd.as_str() {
            "CAPABILITY" => {
                let caps: Vec<&str> = ["IMAP4rev1", "IDLE", "MOVE", "UIDPLUS", "SPECIAL-USE", "ID", "AUTH=PLAIN"].into_iter().filter(|c| !without.iter().any(|x| x == c)).collect();
                write!(w, "* CAPABILITY {}\r\n", caps.join(" "))?;
                ok(&mut w)?;
            }
            "LOGIN" => if state.lock().unwrap().users.get(&a[0]).is_some_and(|p| *p == a[1]) { user = a[0].clone(); ok(&mut w)?; } else { write!(w, "{tag} NO [AUTHENTICATIONFAILED] wrong password\r\n")?; },
            "AUTHENTICATE" => {
                write!(w, "+ \r\n")?;
                let t = unb64(&line(&mut r)?.unwrap_or_default());
                let p: Vec<&str> = t.split('\0').collect();
                if p.len() == 3 && state.lock().unwrap().users.get(p[1]).is_some_and(|x| x == p[2]) { user = p[1].into(); ok(&mut w)?; } else { write!(w, "{tag} NO wrong password\r\n")?; }
            }
            "LOGOUT" => { write!(w, "* BYE\r\n")?; ok(&mut w)?; return Ok(()); }
            "ID" | "NOOP" | "SUBSCRIBE" => ok(&mut w)?,
            "LIST" => {
                let s = state.lock().unwrap();
                for (k, f) in s.folders.range(format!("{user}/")..).take_while(|(k, _)| k.starts_with(&format!("{user}/"))) { write!(w, "* LIST (\\HasNoChildren {}) \"/\" \"{}\"\r\n", f.special, &k[user.len() + 1..])?; }
                drop(s);
                ok(&mut w)?;
            }
            "SELECT" => {
                let path = format!("{user}/{}", a[0]);
                let s = state.lock().unwrap();
                match s.folders.get(&path) {
                    Some(f) => { write!(w, "* {} EXISTS\r\n* OK [UIDVALIDITY {}] ok\r\n* OK [UIDNEXT {}] ok\r\n", f.mails.len(), f.validity, f.next)?; open = path; drop(s); write!(w, "{tag} OK [READ-WRITE] done\r\n")?; }
                    None => write!(w, "{tag} NO no such folder\r\n")?,
                }
            }
            "CREATE" => { state.lock().unwrap().folders.insert(format!("{user}/{}", a[0]), Folder { next: 1, validity: 9, ..Default::default() }); ok(&mut w)?; }
            "DELETE" => { let gone = state.lock().unwrap().folders.remove(&format!("{user}/{}", a[0])).is_some(); if gone { ok(&mut w)? } else { write!(w, "{tag} NO none\r\n")? } }
            "RENAME" => {
                let mut s = state.lock().unwrap();
                let (from, to) = (format!("{user}/{}", a[0]), format!("{user}/{}", a[1]));
                let keys: Vec<String> = s.folders.keys().filter(|k| **k == from || k.starts_with(&format!("{from}/"))).cloned().collect();
                for k in keys { let f = s.folders.remove(&k).unwrap(); s.folders.insert(format!("{to}{}", &k[from.len()..]), f); }
                drop(s);
                ok(&mut w)?;
            }
            "UID SEARCH" => {
                let s = state.lock().unwrap();
                let f = &s.folders[&open];
                let want = a.iter().position(|x| x == "HEADER").map(|i| a[i + 2].clone());
                let list: Vec<String> = f.mails.iter().filter(|m| want.as_ref().is_none_or(|x| header(&m.raw, "Message-ID").is_some_and(|h| h.contains(x.as_str())))).map(|m| m.uid.to_string()).collect();
                write!(w, "* SEARCH {}\r\n", list.join(" "))?;
                drop(s);
                ok(&mut w)?;
            }
            "UID FETCH" => {
                let s = state.lock().unwrap();
                let f = &s.folders[&open];
                let last = f.mails.last().map(|m| m.uid).unwrap_or(0);
                for (i, m) in f.mails.iter().enumerate().filter(|(_, m)| in_set(&a[0], m.uid, last)) {
                    write!(w, "* {} FETCH (UID {} FLAGS ({}) RFC822.SIZE {} INTERNALDATE \"23-Dec-2026 10:00:00 +0900\"", i + 1, m.uid, m.flags.join(" "), m.raw.len())?;
                    let items = a[1].to_uppercase();
                    let end = m.raw.windows(4).position(|x| x == b"\r\n\r\n").map(|p| p + 4).unwrap_or(m.raw.len());
                    let (name, part) = if items.contains("[HEADER") { ("BODY[HEADER]", &m.raw[..end]) } else if items.contains("BODY") { ("BODY[]", &m.raw[..]) } else { write!(w, ")\r\n")?; continue };
                    write!(w, " {name} {{{}}}\r\n", part.len())?;
                    w.write_all(part)?;
                    write!(w, ")\r\n")?;
                }
                drop(s);
                ok(&mut w)?;
            }
            "UID STORE" => {
                let mut s = state.lock().unwrap();
                let add = a[1].starts_with('+');
                let flags: Vec<String> = a[2].trim_matches(['(', ')']).split(' ').map(String::from).collect();
                for m in s.folders.get_mut(&open).unwrap().mails.iter_mut().filter(|m| in_set(&a[0], m.uid, u32::MAX)) { m.flags.retain(|f| !flags.contains(f)); if add { m.flags.extend(flags.clone()); } }
                drop(s);
                ok(&mut w)?;
            }
            "UID COPY" | "UID MOVE" => {
                let mut s = state.lock().unwrap();
                let to = format!("{user}/{}", a[1]);
                if !s.folders.contains_key(&to) { drop(s); write!(w, "{tag} NO [TRYCREATE] none\r\n")?; continue; }
                let list: Vec<Mail> = s.folders[&open].mails.iter().filter(|m| in_set(&a[0], m.uid, u32::MAX)).cloned().collect();
                let (from, new): (Vec<String>, Vec<String>) = list.into_iter().map(|m| (m.uid.to_string(), put(&mut s, &to, m.flags, m.raw).to_string())).unzip();
                if cmd == "UID MOVE" { s.folders.get_mut(&open).unwrap().mails.retain(|m| !from.contains(&m.uid.to_string())); }
                drop(s);
                if without.iter().any(|x| x == "UIDPLUS") { ok(&mut w)? } else { write!(w, "{tag} OK [COPYUID 7 {} {}] done\r\n", from.join(","), new.join(","))? }
            }
            "EXPUNGE" | "UID EXPUNGE" => { state.lock().unwrap().folders.get_mut(&open).unwrap().mails.retain(|m| !(m.flags.iter().any(|f| f == "\\Deleted") && (cmd == "EXPUNGE" || in_set(&a[0], m.uid, u32::MAX)))); ok(&mut w)?; }
            "APPEND" => {
                let n: usize = rest.rsplit('{').next().unwrap().trim_end_matches('}').parse().unwrap();
                write!(w, "+ go\r\n")?;
                let mut raw = vec![0; n];
                r.read_exact(&mut raw)?;
                line(&mut r)?;
                let flags = a.iter().find(|x| x.starts_with('(')).map(|f| f.trim_matches(['(', ')']).split(' ').filter(|f| !f.is_empty()).map(String::from).collect()).unwrap_or_default();
                let uid = put(&mut state.lock().unwrap(), &format!("{user}/{}", a[0]), flags, raw);
                if without.iter().any(|x| x == "UIDPLUS") { ok(&mut w)? } else { write!(w, "{tag} OK [APPENDUID 7 {uid}] done\r\n")? }
            }
            "IDLE" => {
                write!(w, "+ idling\r\n")?;
                let count = |s: &Mutex<State>| s.lock().unwrap().folders.get(&open).map(|f| f.next).unwrap_or(0);
                let before = count(&state);
                r.get_ref().set_read_timeout(Some(Duration::from_millis(50)))?;
                let mut told = false;
                let mut b = Vec::new();
                loop {
                    match r.read_until(b'\n', &mut b) { Ok(0) => return Ok(()), Ok(_) => break, Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {} Err(e) => return Err(e) }
                    if !told && count(&state) != before { told = true; write!(w, "* {} EXISTS\r\n", count(&state))?; }
                }
                r.get_ref().set_read_timeout(None)?;
                ok(&mut w)?;
            }
            _ => write!(w, "{tag} BAD unknown\r\n")?,
        }
    }
    Ok(())
}

fn smtp(c: TcpStream, state: Arc<Mutex<State>>) -> std::io::Result<()> {
    let mut w = c.try_clone()?;
    let mut r = BufReader::new(c);
    write!(w, "220 ready\r\n")?;
    let (mut from, mut to, mut signed) = (String::new(), Vec::new(), false);
    while let Some(l) = line(&mut r)? {
        let u = l.to_uppercase();
        let addr = || l.split(['<', '>']).nth(1).unwrap_or("").to_string();
        if u.starts_with("EHLO") { write!(w, "250-hello\r\n250-8BITMIME\r\n250-DSN\r\n250 AUTH PLAIN LOGIN\r\n")?; }
        else if u.starts_with("AUTH PLAIN ") {
            let t = unb64(&l[11..]);
            let p: Vec<&str> = t.split('\0').collect();
            signed = p.len() == 3 && state.lock().unwrap().users.get(p[1]).is_some_and(|x| x == p[2]);
            if signed { write!(w, "235 ok\r\n")? } else { write!(w, "535 wrong password\r\n")? }
        }
        else if u.starts_with("MAIL") { if signed && !state.lock().unwrap().refuse_smtp { from = addr(); to.clear(); write!(w, "250 ok\r\n")? } else { write!(w, "550 not now\r\n")? } }
        else if u.starts_with("RCPT") { if addr().starts_with("nobody@") { write!(w, "550 no such user\r\n")? } else { to.push(addr()); write!(w, "250 ok\r\n")? } }
        else if u == "DATA" {
            write!(w, "354 go\r\n")?;
            let mut raw = Vec::new();
            loop {
                let mut b = Vec::new();
                if r.read_until(b'\n', &mut b)? == 0 { return Ok(()); }
                if b == b".\r\n" { break; }
                raw.extend_from_slice(if b.starts_with(b"..") { &b[1..] } else { &b });
            }
            let mut s = state.lock().unwrap();
            for t in &to { put(&mut s, &format!("{t}/INBOX"), vec![], raw.clone()); }
            s.sent.push((from.clone(), to.clone(), raw));
            drop(s);
            write!(w, "250 taken\r\n")?;
        }
        else if u == "QUIT" { write!(w, "221 bye\r\n")?; return Ok(()); }
        else { write!(w, "500 what\r\n")?; }
    }
    Ok(())
}

fn pop3(c: TcpStream, state: Arc<Mutex<State>>) -> std::io::Result<()> {
    let mut w = c.try_clone()?;
    let mut r = BufReader::new(c);
    write!(w, "+OK ready\r\n")?;
    let (mut user, mut list, mut gone): (String, Vec<Mail>, Vec<u32>) = Default::default();
    while let Some(l) = line(&mut r)? {
        let (cmd, arg) = l.split_once(' ').unwrap_or((&l, ""));
        let nth = |l: &[Mail]| arg.parse::<usize>().ok().and_then(|n| l.get(n.wrapping_sub(1)).cloned());
        match cmd.to_uppercase().as_str() {
            "USER" => { user = arg.into(); write!(w, "+OK\r\n")?; }
            "PASS" => { let s = state.lock().unwrap(); if s.users.get(&user).is_some_and(|p| p == arg) { list = s.folders[&format!("{user}/INBOX")].mails.clone(); write!(w, "+OK\r\n")? } else { write!(w, "-ERR wrong password\r\n")? } }
            "UIDL" => { write!(w, "+OK\r\n")?; for (i, m) in list.iter().enumerate() { write!(w, "{} u{}\r\n", i + 1, m.uid)?; } write!(w, ".\r\n")?; }
            "RETR" => if let Some(m) = nth(&list) { write!(w, "+OK\r\n")?; for l in m.raw.split_inclusive(|b| *b == b'\n') { if l.starts_with(b".") { w.write_all(b".")?; } w.write_all(l)?; } write!(w, "\r\n.\r\n")?; } else { write!(w, "-ERR\r\n")?; },
            "DELE" => { gone.extend(nth(&list).map(|m| m.uid)); write!(w, "+OK\r\n")?; }
            "QUIT" => { if let Some(f) = state.lock().unwrap().folders.get_mut(&format!("{user}/INBOX")) { f.mails.retain(|m| !gone.contains(&m.uid)); } write!(w, "+OK\r\n")?; return Ok(()); }
            _ => write!(w, "-ERR\r\n")?,
        }
    }
    Ok(())
}

/// CalDAV at /cal/, CardDAV at /card/ (user "u", password "p"), a calendar to subscribe to at
/// /holidays.ics, and an OAuth token address at /token.
fn http(c: TcpStream, state: Arc<Mutex<State>>) -> std::io::Result<()> {
    let mut w = c.try_clone()?;
    let mut r = BufReader::new(c);
    while let Some(first) = line(&mut r)? {
        let mut head = BTreeMap::new();
        while let Some(l) = line(&mut r)? { if l.is_empty() { break; } if let Some((k, v)) = l.split_once(':') { head.insert(k.to_lowercase(), v.trim().to_string()); } }
        let mut body = vec![0; head.get("content-length").and_then(|n| n.parse().ok()).unwrap_or(0)];
        r.read_exact(&mut body)?;
        let body = String::from_utf8_lossy(&body).into_owned();
        let mut p = first.split(' ');
        let (method, path) = (p.next().unwrap_or("").to_string(), p.next().unwrap_or("").to_string());
        let mut s = state.lock().unwrap();
        s.log.push(format!("{method} {path}"));
        let kind = if path.starts_with("/card") { "addressbook" } else { "calendar" };
        let (code, extra, out) = if path == "/token" {
            (200, String::new(), if body.contains("refresh_token=good") { "{\"access_token\":\"fresh\",\"expires_in\":3600}".to_string() } else { "{\"error\":\"invalid_grant\"}".into() })
        } else if path == "/holidays.ics" {
            (200, String::new(), "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:h1\r\nDTSTART;VALUE=DATE:20270101\r\nSUMMARY:New Year\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n".into())
        } else if head.get("authorization").map(String::as_str) != Some("Basic dTpw") { (401, String::new(), String::new()) } else {
            match method.as_str() {
                "PROPFIND" if path == "/cal/" || path == "/card/" => {
                    let mut x = format!("<d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>{path}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><x:{kind} xmlns:x=\"x\"/></d:resourcetype><d:displayname>Shared</d:displayname></d:prop></d:propstat></d:response>");
                    for (k, v) in s.dav.range(path.clone()..).take_while(|(k, _)| k.starts_with(&path)) { x.push_str(&format!("<d:response><d:href>{k}</d:href><d:propstat><d:prop><d:getetag>\"{}\"</d:getetag></d:prop></d:propstat></d:response>", v.0)); }
                    (207, String::new(), x + "</d:multistatus>")
                }
                "GET" => match s.dav.get(&path) { Some(v) => (200, format!("ETag: \"{}\"\r\n", v.0), v.1.clone()), None => (404, String::new(), String::new()) },
                "PUT" => {
                    let old = s.dav.get(&path).map(|v| v.0);
                    let fits = match (old, head.get("if-match"), head.contains_key("if-none-match")) { (Some(n), Some(m), _) => *m == format!("\"{n}\""), (Some(_), None, _) => false, (None, m, _) => m.is_none() };
                    if fits { let n = old.unwrap_or(0) + 1; s.dav.insert(path, (n, body)); (201, format!("ETag: \"{n}\"\r\n"), String::new()) } else { (412, String::new(), String::new()) }
                }
                "DELETE" => { let there = s.dav.remove(&path).is_some(); (if there { 204 } else { 404 }, String::new(), String::new()) }
                _ => (404, String::new(), String::new()),
            }
        };
        drop(s);
        write!(w, "HTTP/1.1 {code} X\r\n{extra}Content-Length: {}\r\n\r\n{out}", out.len())?;
    }
    Ok(())
}
