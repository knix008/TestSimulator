//! Signing in with the organization's directory (LDAP, as directory servers of most companies and
//! schools speak it): the server looks the person up with its own service sign-in, then signs in as
//! that person with the password given. ldaps:// is TLS from the start; ldap:// asks for TLS
//! (StartTLS) when the settings say so. Only what this needs of the protocol (RFC 4511) is here.

use crate::config::Config;
use crate::outnet::{self, Stream};
use std::io::{Read, Write};
use std::time::Duration;

const T: Duration = Duration::from_secs(10);

/// Who signed in.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Person {
    pub dn: String,
    pub login: String,
    pub name: String,
    pub email: String,
    /// The names of the groups the directory lists for them (memberOf).
    pub groups: Vec<String>,
}

pub fn configured(cfg: &Config) -> bool {
    !cfg.ldap_url.trim().is_empty()
}

/// ldap://host[:port] or ldaps://host[:port] → host, port, TLS from the start.
pub fn parse_url(url: &str) -> Option<(String, u16, bool)> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let tls = match scheme.to_ascii_lowercase().as_str() {
        "ldap" => false,
        "ldaps" => true,
        _ => return None,
    };
    let authority = rest.split('/').next().unwrap_or("");
    let default = if tls { 636 } else { 389 };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !h.ends_with(':') && !h.is_empty() => (h.trim_matches(['[', ']']), p.parse().ok()?),
        _ => (authority.trim_matches(['[', ']']), default),
    };
    (!host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:".contains(c))).then(|| (host.to_string(), port, tls))
}

// ───────── BER

pub fn tlv(tag: u8, body: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    let n = body.len();
    if n < 128 {
        out.push(n as u8);
    } else {
        let b = n.to_be_bytes();
        let skip = b.iter().take_while(|x| **x == 0).count();
        out.push(0x80 | (b.len() - skip) as u8);
        out.extend_from_slice(&b[skip..]);
    }
    out.extend_from_slice(body);
    out
}

fn int(tag: u8, v: i64) -> Vec<u8> {
    let b = v.to_be_bytes();
    let mut i = 0;
    while i < 7 && ((b[i] == 0 && b[i + 1] < 128) || (b[i] == 255 && b[i + 1] >= 128)) {
        i += 1;
    }
    tlv(tag, &b[i..])
}

/// One element: its tag, its content, and what follows. None: not whole yet (or not BER).
pub fn read_tlv(data: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (tag, first) = (*data.first()?, *data.get(1)?);
    let (len, at) = if first < 128 {
        (first as usize, 2)
    } else {
        let n = (first & 127) as usize;
        if n == 0 || n > 4 {
            return None;
        }
        let mut len = 0usize;
        for b in data.get(2..2 + n)? {
            len = (len << 8) | *b as usize;
        }
        (len, 2 + n)
    };
    let end = at.checked_add(len)?;
    Some((tag, data.get(at..end)?, &data[end..]))
}

pub fn children(mut data: &[u8]) -> Vec<(u8, Vec<u8>)> {
    let mut out = Vec::new();
    while let Some((t, body, rest)) = read_tlv(data) {
        out.push((t, body.to_vec()));
        data = rest;
    }
    out
}

/// A value inside a search filter's text (RFC 4515).
pub fn escape(value: &str) -> String {
    value.bytes().map(|b| if b.is_ascii_alphanumeric() || b"@.-_ ".contains(&b) { (b as char).to_string() } else { format!("\\{b:02x}") }).collect()
}

/// A search filter's text as the protocol has it: (&…) (|…) (!…) (a=b) (a=*) (a=b*c) (a>=b) (a<=b).
pub fn filter(text: &str) -> Option<Vec<u8>> {
    let (f, rest) = filter_at(text.trim())?;
    rest.trim().is_empty().then_some(f)
}

fn filter_at(t: &str) -> Option<(Vec<u8>, &str)> {
    let t = t.strip_prefix('(')?;
    let tag = match t.chars().next()? {
        '&' => 0xA0,
        '|' => 0xA1,
        '!' => 0xA2,
        _ => {
            let end = t.find(')')?;
            return Some((item(&t[..end])?, &t[end + 1..]));
        }
    };
    let mut rest = t[1..].trim_start();
    let mut body = Vec::new();
    while rest.starts_with('(') {
        let (f, r) = filter_at(rest)?;
        body.extend(f);
        rest = r.trim_start();
    }
    Some((tlv(tag, &body), rest.strip_prefix(')')?))
}

fn unescape(v: &str) -> Option<Vec<u8>> {
    let b = v.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\\' {
            out.push(u8::from_str_radix(std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    Some(out)
}

fn item(t: &str) -> Option<Vec<u8>> {
    let (attr, value) = t.split_once('=')?;
    let (attr, tag) = match attr.as_bytes().last()? {
        b'>' => (&attr[..attr.len() - 1], 0xA5),
        b'<' => (&attr[..attr.len() - 1], 0xA6),
        b'~' => (&attr[..attr.len() - 1], 0xA8),
        _ => (attr, 0xA3),
    };
    let name = attr.trim();
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || "-;.".contains(c)) {
        return None;
    }
    if tag == 0xA3 && value == "*" {
        return Some(tlv(0x87, name.as_bytes()));
    }
    let mut body = tlv(4, name.as_bytes());
    if tag == 0xA3 && value.contains('*') {
        let parts: Vec<&str> = value.split('*').collect();
        let mut subs = Vec::new();
        for (i, p) in parts.iter().enumerate().filter(|(_, p)| !p.is_empty()) {
            subs.extend(tlv(if i == 0 { 0x80 } else if i + 1 == parts.len() { 0x82 } else { 0x81 }, &unescape(p)?));
        }
        body.extend(tlv(0x30, &subs));
        return Some(tlv(0xA4, &body));
    }
    body.extend(tlv(4, &unescape(value)?));
    Some(tlv(tag, &body))
}

// ───────── the conversation

struct Conn {
    s: Box<dyn Stream>,
    buf: Vec<u8>,
    id: i64,
}

/// One entry a search found: its name and its attributes.
pub type Entry = (String, Vec<(String, Vec<String>)>);

impl Conn {
    fn send(&mut self, op: &[u8]) -> Result<(), String> {
        self.id += 1;
        let mut body = int(2, self.id);
        body.extend_from_slice(op);
        self.s.write_all(&tlv(0x30, &body)).and_then(|_| self.s.flush()).map_err(|e| format!("ldap.send: {e}"))
    }

    /// The next message for the request under way: its tag and content.
    fn next(&mut self) -> Result<(u8, Vec<u8>), String> {
        let end = std::time::Instant::now() + T;
        loop {
            if let Some((_, body, rest)) = read_tlv(&self.buf) {
                let left = rest.len();
                let parts = children(body);
                let n = self.buf.len() - left;
                self.buf.drain(..n);
                let id = parts.first().map(|(_, b)| b.iter().fold(0i64, |a, x| (a << 8) | i64::from(*x))).unwrap_or(0);
                match parts.into_iter().nth(1) {
                    Some(p) if id == self.id => return Ok(p),
                    // The server ends the conversation by itself.
                    Some((0x78, b)) if id == 0 => return Err(format!("ldap.closed: {}", result(&b).1)),
                    _ => continue,
                }
            }
            if self.buf.len() > 4 << 20 || std::time::Instant::now() > end {
                return Err("ldap.timeout".into());
            }
            let mut chunk = [0u8; 8192];
            match self.s.read(&mut chunk) {
                Ok(0) => return Err("ldap.closed".into()),
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut | std::io::ErrorKind::Interrupted) => {}
                Err(e) => return Err(format!("ldap.read: {e}")),
            }
        }
    }

    /// A simple bind. Ok(false): the name or the password is wrong.
    fn bind(&mut self, dn: &str, password: &str) -> Result<bool, String> {
        let mut b = int(2, 3);
        b.extend(tlv(4, dn.as_bytes()));
        b.extend(tlv(0x80, password.as_bytes()));
        self.send(&tlv(0x60, &b))?;
        let (_, body) = self.next()?;
        match result(&body) {
            (0, _) => Ok(true),
            // invalidCredentials, and what servers say of an account they refuse.
            (49 | 48 | 50 | 53 | 32, _) => Ok(false),
            (c, text) => Err(format!("ldap.bind {c}: {text}")),
        }
    }

    fn search(&mut self, base: &str, filter_text: &str, attrs: &[&str]) -> Result<Vec<Entry>, String> {
        let mut b = tlv(4, base.as_bytes());
        b.extend(int(10, 2)); // the whole tree
        b.extend(int(10, 3)); // follow aliases
        b.extend(int(2, 2)); // two are enough to know the filter is not exact
        b.extend(int(2, 10));
        b.extend(tlv(1, &[0]));
        b.extend(filter(filter_text).ok_or("ldap.badFilter")?);
        b.extend(tlv(0x30, &attrs.iter().flat_map(|a| tlv(4, a.as_bytes())).collect::<Vec<u8>>()));
        self.send(&tlv(0x63, &b))?;
        let mut out = Vec::new();
        loop {
            let (tag, body) = self.next()?;
            match tag {
                0x64 => {
                    let c = children(&body);
                    let text = |b: &[u8]| String::from_utf8_lossy(b).into_owned();
                    let dn = c.first().map(|x| text(&x.1)).unwrap_or_default();
                    let attrs = c.get(1).map(|x| children(&x.1)).unwrap_or_default();
                    let attrs = attrs.iter().map(|(_, a)| { let p = children(a); (p.first().map(|x| text(&x.1).to_lowercase()).unwrap_or_default(), p.get(1).map(|v| children(&v.1).iter().map(|x| text(&x.1)).collect()).unwrap_or_default()) }).collect();
                    out.push((dn, attrs));
                }
                0x65 => {
                    return match result(&body) {
                        (0 | 4, _) => Ok(out),
                        (32, _) => Err("ldap.badBase".into()),
                        (c, text) => Err(format!("ldap.search {c}: {text}")),
                    };
                }
                _ => {}
            }
        }
    }
}

/// resultCode and the server's message of an answer.
fn result(body: &[u8]) -> (i64, String) {
    let c = children(body);
    let code = c.first().map(|(_, b)| b.iter().fold(0i64, |a, x| (a << 8) | i64::from(*x))).unwrap_or(-1);
    (code, c.get(2).map(|(_, b)| String::from_utf8_lossy(b).into_owned()).unwrap_or_default())
}

fn open(cfg: &Config) -> Result<Conn, String> {
    let (host, port, tls) = parse_url(&cfg.ldap_url).ok_or("ldap.badUrl")?;
    let err = |e: std::io::Error| format!("ldap.connect: {e}");
    let pin = cfg.ldap_fingerprint.trim();
    if tls && !pin.is_empty() {
        return Ok(Conn { s: outnet::open_pinned(&host, port, pin, T).map_err(err)?, buf: Vec::new(), id: 0 });
    }
    if tls || !cfg.ldap_starttls {
        return Ok(Conn { s: outnet::open(&host, port, tls, T).map_err(err)?, buf: Vec::new(), id: 0 });
    }
    use std::net::ToSocketAddrs;
    let addr = (host.as_str(), port).to_socket_addrs().map_err(err)?.next().ok_or("ldap.connect: no address")?;
    let tcp = std::net::TcpStream::connect_timeout(&addr, T).map_err(err)?;
    tcp.set_read_timeout(Some(T)).map_err(err)?;
    tcp.set_write_timeout(Some(T)).map_err(err)?;
    let plain = tcp.try_clone().map_err(err)?;
    let mut c = Conn { s: Box::new(crate::wait::Waiting(plain)), buf: Vec::new(), id: 0 };
    c.send(&tlv(0x77, &tlv(0x80, b"1.3.6.1.4.1.1466.20037")))?;
    let (_, body) = c.next()?;
    let (code, text) = result(&body);
    if code != 0 {
        return Err(format!("ldap.startTls {code}: {text}"));
    }
    Ok(Conn { s: if pin.is_empty() { outnet::tls_wrap(tcp, &host) } else { outnet::tls_wrap_pinned(tcp, pin) }.map_err(err)?, buf: Vec::new(), id: c.id })
}

/// Looks a person up and signs in as them. Ok(None): no such person, or the password is wrong.
pub fn sign_in(cfg: &Config, login: &str, password: &str) -> Result<Option<Person>, String> {
    // An empty password would be an anonymous sign-in, which a directory says yes to.
    if login.trim().is_empty() || password.is_empty() {
        return Ok(None);
    }
    let mut c = open(cfg)?;
    if !cfg.ldap_bind_dn.is_empty() && !c.bind(&cfg.ldap_bind_dn, &cfg.ldap_bind_password)? {
        return Err("ldap.serviceSignIn".into());
    }
    let Some(p) = find(cfg, &mut c, login)? else { return Ok(None) };
    // As that person, on a connection of its own.
    let mut mine = open(cfg)?;
    Ok(mine.bind(&p.dn, password)?.then_some(p))
}

fn find(cfg: &Config, c: &mut Conn, login: &str) -> Result<Option<Person>, String> {
    let pattern = if cfg.ldap_filter.trim().is_empty() { "(|(uid={login})(sAMAccountName={login})(mail={login}))" } else { cfg.ldap_filter.trim() };
    let text = pattern.replace("{login}", &escape(login.trim()));
    let attr = |set: &str, default: &str| if set.trim().is_empty() { default.to_string() } else { set.trim().to_lowercase() };
    let (name_a, mail_a) = (attr(&cfg.ldap_name_attr, "displayname"), attr(&cfg.ldap_mail_attr, "mail"));
    let found = c.search(&cfg.ldap_base, &text, &[&name_a, &mail_a, "cn", "uid", "sAMAccountName", "memberOf"])?;
    if found.len() > 1 {
        return Err("ldap.severalPeople".into());
    }
    let Some((dn, attrs)) = found.into_iter().next() else { return Ok(None) };
    let get = |k: &str| attrs.iter().find(|(a, _)| *a == k).and_then(|(_, v)| v.first().cloned()).unwrap_or_default();
    let or = |a: String, b: String| if a.is_empty() { b } else { a };
    let groups = attrs.iter().find(|(a, _)| a == "memberof").map(|(_, v)| v.iter().filter_map(|g| g.split(',').next()).filter_map(|rdn| rdn.split_once('=').map(|(_, n)| n.to_string())).collect()).unwrap_or_default();
    Ok(Some(Person { login: or(or(get("uid"), get("samaccountname")), login.trim().to_string()).to_lowercase(), name: or(get(&name_a), get("cn")), email: get(&mail_a).to_lowercase(), dn, groups }))
}

/// The console's check: the service sign-in and the search work (`login`: someone to look for).
pub fn test(cfg: &Config, login: &str) -> Result<Option<Person>, String> {
    let mut c = open(cfg)?;
    if !cfg.ldap_bind_dn.is_empty() && !c.bind(&cfg.ldap_bind_dn, &cfg.ldap_bind_password)? {
        return Err("ldap.serviceSignIn".into());
    }
    find(cfg, &mut c, if login.trim().is_empty() { "nobody" } else { login })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ber_and_filters() {
        assert_eq!(int(2, 3), [2, 1, 3]);
        assert_eq!(int(2, 200), [2, 2, 0, 200]);
        let long = tlv(4, &[7; 300]);
        assert_eq!(&long[..4], [4, 0x82, 1, 44]);
        let (t, b, rest) = read_tlv(&long).unwrap();
        assert_eq!((t, b.len(), rest.len()), (4, 300, 0));
        assert!(read_tlv(&long[..50]).is_none(), "not whole yet");
        assert_eq!(filter("(uid=kim)").unwrap(), [0xA3, 10, 4, 3, b'u', b'i', b'd', 4, 3, b'k', b'i', b'm']);
        assert_eq!(filter("(mail=*)").unwrap(), [0x87, 4, b'm', b'a', b'i', b'l']);
        assert_eq!(filter("(&(a=b)(!(c=d)))").unwrap()[0], 0xA0);
        assert_eq!(children(&children(&filter("(cn=K*m)").unwrap())[0].1).len(), 2);
        assert!(filter("(uid=kim").is_none() && filter("uid=kim").is_none() && filter("(=x)").is_none());
        // What someone types cannot change the filter.
        assert_eq!(escape("a)(uid=*"), "a\\29\\28uid\\3d\\2a");
        assert_eq!(filter(&format!("(uid={})", escape("a)(b=*"))).unwrap()[0], 0xA3);
        assert_eq!(parse_url("ldaps://dir.example.org"), Some(("dir.example.org".into(), 636, true)));
        assert_eq!(parse_url("ldap://127.0.0.1:3890/x"), Some(("127.0.0.1".into(), 3890, false)));
        assert!(parse_url("http://x").is_none() && parse_url("ldap://").is_none());
    }
}
