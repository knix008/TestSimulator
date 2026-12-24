//! Recorded network traffic (.pcap, .pcapng) found in a folder: what went over the network where
//! others could read it. Nothing is recorded here, only read.
use super::watch::Bad;
use super::{source, Job};
use crate::error::Result;
use crate::model::{Confidence, Finding};
use crate::util::{clip, mask};
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::sync::OnceLock;

const LARGEST: u64 = 512 << 20;
/// The beginning of a conversation says what it is.
const EACH: usize = 48 << 10;
const ALL: usize = 256 << 20;

macro_rules! re {
    ($t:expr) => {{
        static R: OnceLock<Regex> = OnceLock::new();
        R.get_or_init(|| Regex::new($t).unwrap())
    }};
}
pub fn is_capture(name: &str) -> bool {
    let n = name.to_lowercase();
    n.ends_with(".pcap") || n.ends_with(".pcapng") || n.ends_with(".cap")
}

fn u16_at(b: &[u8], n: usize, big: bool) -> Option<u16> {
    let x: [u8; 2] = b.get(n..n + 2)?.try_into().ok()?;
    Some(if big { u16::from_be_bytes(x) } else { u16::from_le_bytes(x) })
}
fn u32_at(b: &[u8], n: usize, big: bool) -> Option<u32> {
    let x: [u8; 4] = b.get(n..n + 4)?.try_into().ok()?;
    Some(if big { u32::from_be_bytes(x) } else { u32::from_le_bytes(x) })
}
/// Calls `each` with the link type and the bytes of every packet. None: not such a file.
pub fn packets(b: &[u8], mut each: impl FnMut(u32, &[u8])) -> Option<usize> {
    let mut count = 0;
    let first = u32_at(b, 0, true)?;
    if first == 0x0a0d_0d0a {
        let (mut at, mut big, mut links) = (0, false, vec![]);
        while at + 12 <= b.len() {
            let kind = u32_at(b, at, big)?;
            if u32_at(b, at, true)? == 0x0a0d_0d0a {
                big = u32_at(b, at + 8, true)? == 0x1a2b_3c4d;
                links.clear();
            }
            let size = u32_at(b, at + 4, big)? as usize;
            if size < 12 || at.checked_add(size).is_none_or(|e| e > b.len()) { break }
            let block = &b[at + 8..at + size - 4];
            match kind {
                1 => links.push(u16_at(block, 0, big).unwrap_or(1) as u32),
                6 => if let (Some(i), Some(n)) = (u32_at(block, 0, big), u32_at(block, 12, big)) {
                    if let Some(p) = block.get(20..20usize.saturating_add(n as usize)) { count += 1; each(links.get(i as usize).copied().unwrap_or(1), p) }
                },
                3 => if let Some(p) = block.get(4..) { count += 1; each(links.first().copied().unwrap_or(1), p) },
                _ => {}
            }
            at += size;
        }
        return Some(count);
    }
    let big = match first { 0xa1b2_c3d4 | 0xa1b2_3c4d => true, 0xd4c3_b2a1 | 0x4d3c_b2a1 => false, _ => return None };
    let link = u32_at(b, 20, big)? & 0xffff;
    let mut at = 24;
    while let Some(n) = u32_at(b, at + 8, big) {
        let Some(p) = b.get(at + 16..(at + 16).saturating_add(n as usize)) else { break };
        count += 1;
        each(link, p);
        at += 16 + n as usize;
    }
    Some(count)
}

type End = (IpAddr, u16);
#[derive(Default)]
struct Stream { first: Option<u32>, parts: Vec<(i32, Vec<u8>)>, size: usize }
impl Stream {
    /// The bytes in order, each once.
    fn text(&self) -> Vec<u8> {
        let mut l: Vec<_> = self.parts.iter().collect();
        l.sort_by_key(|p| p.0);
        let (mut out, mut next): (Vec<u8>, i64) = (vec![], i64::MIN);
        for (at, p) in l {
            let (at, end) = (*at as i64, *at as i64 + p.len() as i64);
            if end <= next { continue }
            out.extend(&p[(next - at).clamp(0, p.len() as i64) as usize..]);
            next = end;
        }
        out
    }
}
/// What a recording holds, put together from its packets.
#[derive(Default)]
pub struct Traffic {
    streams: BTreeMap<(End, End), Stream>,
    held: usize,
    /// UDP to these ports, one of each kind.
    datagrams: BTreeSet<(End, End, Vec<u8>)>,
    arp: BTreeMap<Ipv4Addr, BTreeSet<[u8; 6]>>,
    asked: HashMap<(IpAddr, IpAddr), HashSet<u16>>,
    pub hosts: BTreeMap<IpAddr, (usize, usize)>,
}
impl Traffic {
    pub fn add(&mut self, link: u32, p: &[u8]) {
        let _ = self.frame(link, p);
    }
    fn frame(&mut self, link: u32, p: &[u8]) -> Option<()> {
        let (mut kind, mut at) = match link {
            1 => (u16_at(p, 12, true)?, 14),
            113 => (u16_at(p, 14, true)?, 16),
            276 => (u16_at(p, 0, true)?, 20),
            0 | 108 => (0, 4),
            12 | 14 | 101 | 228 | 229 => (0, 0),
            _ => return None,
        };
        while matches!(kind, 0x8100 | 0x88a8) { kind = u16_at(p, at + 2, true)?; at += 4 }
        let b = p.get(at..)?;
        if kind == 0x0806 {
            let ip = Ipv4Addr::from(<[u8; 4]>::try_from(b.get(14..18)?).ok()?);
            if !ip.is_unspecified() { self.arp.entry(ip).or_default().insert(b.get(8..14)?.try_into().ok()?); }
            return Some(());
        }
        if !matches!(kind, 0 | 0x0800 | 0x86dd) { return None }
        let (from, to, protocol, body): (IpAddr, IpAddr, u8, &[u8]) = match b.first()? >> 4 {
            4 => {
                let head = (b[0] & 15) as usize * 4;
                // Later pieces of a packet that was cut up have no ports of their own.
                if u16_at(b, 6, true)? & 0x1fff != 0 { return None }
                let end = (u16_at(b, 2, true)? as usize).clamp(head, b.len().max(head));
                (Ipv4Addr::from(<[u8; 4]>::try_from(b.get(12..16)?).ok()?).into(), Ipv4Addr::from(<[u8; 4]>::try_from(b.get(16..20)?).ok()?).into(), *b.get(9)?, b.get(head..end)?)
            }
            6 => {
                let (mut next, mut at) = (*b.get(6)?, 40);
                while matches!(next, 0 | 43 | 60) { next = *b.get(at)?; at += (*b.get(at + 1)? as usize + 1) * 8 }
                (Ipv6Addr::from(<[u8; 16]>::try_from(b.get(8..24)?).ok()?).into(), Ipv6Addr::from(<[u8; 16]>::try_from(b.get(24..40)?).ok()?).into(), next, b.get(at..)?)
            }
            _ => return None,
        };
        for h in [from, to] { let x = self.hosts.entry(h).or_default(); x.0 += 1; x.1 += p.len() }
        let (a, z) = ((from, u16_at(body, 0, true)?), (to, u16_at(body, 2, true)?));
        match protocol {
            6 => {
                let (seq, flags) = (u32_at(body, 4, true)?, *body.get(13)?);
                if flags & 0x12 == 2 { self.asked.entry((from, to)).or_default().insert(z.1); }
                let data = body.get((*body.get(12)? >> 4) as usize * 4..)?;
                if data.is_empty() || self.held > ALL { return None }
                let s = self.streams.entry((a, z)).or_default();
                if s.size >= EACH { return None }
                let at = seq.wrapping_sub(*s.first.get_or_insert(seq)) as i32;
                s.size += data.len();
                self.held += data.len();
                s.parts.push((at, data.to_vec()));
            }
            17 if matches!(z.1, 53 | 161 | 162) => {
                let data = body.get(8..)?;
                if self.datagrams.len() < 200_000 { self.datagrams.insert(((from, 0), z, data.to_vec())); }
            }
            _ => {}
        }
        Some(())
    }
}

/// The handshake messages at the beginning of a TLS conversation.
fn handshake(b: &[u8]) -> Vec<(u8, Vec<u8>)> {
    let (mut at, mut all) = (0, vec![]);
    while b.get(at) == Some(&0x16) && b.get(at + 1) == Some(&3) {
        let Some(n) = u16_at(b, at + 3, true) else { break };
        let Some(p) = b.get(at + 5..) else { break };
        all.extend(&p[..p.len().min(n as usize)]);
        at += 5 + n as usize;
    }
    let (mut out, mut at) = (vec![], 0);
    while let Some(h) = all.get(at..at + 4) {
        let n = u32::from_be_bytes([0, h[1], h[2], h[3]]) as usize;
        let Some(m) = all.get(at + 4..at + 4 + n) else { break };
        out.push((h[0], m.to_vec()));
        at += 4 + n;
    }
    out
}
/// What a server chose: version and cipher; what a client asked for: the name.
#[derive(Debug, PartialEq)]
pub enum Hello { Server(u16, u16), Client(String) }
pub fn hello(b: &[u8]) -> Option<Hello> {
    let (kind, m) = handshake(b).into_iter().next()?;
    let session = *m.get(34)? as usize;
    let extension = |mut at: usize, wanted: u16| -> Option<Vec<u8>> {
        let end = at + 2 + u16_at(&m, at, true)? as usize;
        at += 2;
        while at + 4 <= end {
            let n = u16_at(&m, at + 2, true)? as usize;
            if u16_at(&m, at, true)? == wanted { return m.get(at + 4..at + 4 + n).map(<[u8]>::to_vec) }
            at += 4 + n;
        }
        None
    };
    match kind {
        2 => {
            let cipher = u16_at(&m, 35 + session, true)?;
            let version = extension(38 + session, 43).and_then(|x| u16_at(&x, 0, true)).unwrap_or(u16_at(&m, 0, true)?);
            Some(Hello::Server(version, cipher))
        }
        1 => {
            let mut at = 35 + session;
            at += 2 + u16_at(&m, at, true)? as usize;
            at += 1 + *m.get(at)? as usize;
            let x = extension(at, 0)?;
            Some(Hello::Client(String::from_utf8_lossy(x.get(5..5 + u16_at(&x, 3, true)? as usize)?).to_lowercase()))
        }
        _ => None,
    }
}
fn weak(cipher: u16) -> Option<&'static str> {
    Some(match cipher {
        0x0000..=0x0002 | 0x003b | 0xc001 | 0xc006 | 0xc00b | 0xc010 => "NULL",
        0x0003 | 0x0006 | 0x0008 | 0x000b | 0x000e | 0x0011 | 0x0014 | 0x0017 | 0x0019 => "EXPORT",
        0x0004 | 0x0005 | 0x0018 | 0xc002 | 0xc007 | 0xc00c | 0xc011 => "RC4",
        0x0009 | 0x000c | 0x000f | 0x0012 | 0x0015 | 0x001a => "DES",
        0x000a | 0x000d | 0x0010 | 0x0013 | 0x0016 | 0x001b | 0xc003 | 0xc008 | 0xc00d | 0xc012 => "3DES",
        _ => return None,
    })
}
fn name_asked(b: &[u8]) -> Option<String> {
    // A question, not an answer.
    if b.get(2)? & 0x80 != 0 { return None }
    let (mut at, mut parts) = (12, vec![]);
    while let Some(&n) = b.get(at).filter(|n| **n > 0) {
        parts.push(String::from_utf8_lossy(b.get(at + 1..at + 1 + n as usize)?).to_lowercase());
        at += 1 + n as usize;
    }
    (!parts.is_empty()).then(|| parts.join("."))
}
/// The community name of SNMP 1 or 2c.
fn community(b: &[u8]) -> Option<String> {
    let at = match *b.get(1)? { n if n < 0x80 => 2, n => 2 + (n & 0x7f) as usize };
    let (v, n) = (b.get(at..at + 3)?, *b.get(at + 4)? as usize);
    if b[0] != 0x30 || v[..2] != [2, 1] || v[2] > 1 || b.get(at + 3) != Some(&4) { return None }
    b.get(at + 5..at + 5 + n).map(|c| String::from_utf8_lossy(c).into_owned())
}

pub fn scan(job: &Job, files: &[(String, PathBuf)], bad: &Bad) -> Result<()> {
    for (n, (rel, path)) in files.iter().enumerate() {
        job.check()?;
        job.step("traffic", n, files.len());
        if std::fs::metadata(path).map_or(0, |m| m.len()) > LARGEST { job.note("capture-too-big", rel); continue }
        let Ok(b) = std::fs::read(path) else { job.note("not-readable", rel); continue };
        let mut t = Traffic::default();
        if packets(&b, |link, p| t.add(link, p)).is_none() { job.note("not-capture", rel); continue }
        drop(b);
        for (h, (count, size)) in t.hosts.iter().filter(|h| !h.0.is_multicast() && *h.0 != IpAddr::V4(Ipv4Addr::BROADCAST)).take(2000) {
            job.asset("host", h.to_string(), "", rel, format!("{count} packets · {} KB", size.div_ceil(1024)));
        }
        for f in judge(&t, rel, bad) { job.add(f) }
        for r in RULES { if *r != "traffic.bad-address" || !bad.names.is_empty() || !bad.addresses.is_empty() { job.looked(r) } }
    }
    Ok(())
}
const RULES: &[&str] = &["traffic.password", "traffic.session", "traffic.http", "traffic.telnet", "traffic.snmp", "traffic.old-tls", "traffic.weak-cipher", "traffic.smb1", "traffic.arp-conflict", "traffic.port-scan", "traffic.bad-address"];

pub fn judge(t: &Traffic, rel: &str, bad: &Bad) -> Vec<Finding> {
    let mut out: BTreeMap<(String, String), Finding> = BTreeMap::new();
    let mut tell = |rule: &str, from: IpAddr, to: String, key: String, evidence: String| {
        out.entry((rule.into(), format!("{to} {key}"))).or_insert_with(|| Finding::of(rule, format!("{rel}: {from} → {to}")).param("file", rel).param("name", &to).param("key", format!("{to} {key}")).evidence(clip(&evidence, 300)));
    };
    let mut places: BTreeMap<String, (IpAddr, String)> = BTreeMap::new();
    for ((from, to), s) in &t.streams {
        let b = s.text();
        let there = format!("{}:{}", to.0, to.1);
        if let Some(h) = hello(&b) {
            match h {
                Hello::Client(n) => { places.entry(n).or_insert((from.0, there)); }
                // The server's side of the conversation.
                Hello::Server(v, c) => {
                    let here = format!("{}:{}", from.0, from.1);
                    if v < 0x0303 { tell("traffic.old-tls", to.0, here.clone(), format!("{v:x}"), match v { 0x0302 => "TLS 1.1", 0x0301 => "TLS 1.0", _ => "SSL 3.0" }.into()) }
                    if let Some(w) = weak(c) { tell("traffic.weak-cipher", to.0, here, w.into(), format!("{w} (0x{c:04x})")) }
                }
            }
            continue;
        }
        if b.get(4..8) == Some(b"\xffSMB") && to.1 == 445 { tell("traffic.smb1", from.0, there, String::new(), "SMB 1".into()); continue }
        if to.1 == 23 { tell("traffic.telnet", from.0, there, String::new(), String::new()); continue }
        if from.1 < 1024 && to.1 >= 1024 { continue }
        let text = String::from_utf8_lossy(&b);
        if let Some(first) = re!(r"^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) HTTP/1").captures(&text) {
            let host = re!(r"(?im)^host:\s*([^\s:]+)").captures(&text).map(|c| c[1].to_lowercase());
            let site = host.clone().unwrap_or_else(|| there.clone());
            if let Some(h) = &host { places.entry(h.clone()).or_insert((from.0, there.clone())); }
            let line = source::hide(&text.lines().next().unwrap_or("").replace(&first[1], first[1].split('?').next().unwrap_or("")));
            // A server that only sends people on to https did its part.
            let back = t.streams.get(&(*to, *from)).map(|s| String::from_utf8_lossy(&s.text()).into_owned()).unwrap_or_default();
            if !re!(r"(?is)^HTTP/1\.\d 30\d .*?\r?\nlocation:\s*https://").is_match(&back) { tell("traffic.http", from.0, site.clone(), String::new(), line.clone()) }
            let secret = re!(r"(?i)(?:^|[?&\n])((?:user_?|login_?|new_?)?(?:password|passwd|passwort|pass|pwd|pw))=([^&\s]+)").captures(&text).map(|c| format!("{}={}", &c[1], mask(&c[2])));
            let basic = re!(r"(?im)^authorization:\s*basic\s+(\S+)").captures(&text).map(|c| format!("Authorization: Basic {}", mask(&c[1])));
            if let Some(x) = secret.or(basic) { tell("traffic.password", from.0, site.clone(), "HTTP".into(), format!("{line}\n{x}")) }
            if let Some(c) = re!(r"(?im)^cookie:.*?([\w.-]*(?:sess|sid|token|auth)[\w.-]*)=([^;\s]+)").captures(&text) { tell("traffic.session", from.0, site, c[1].into(), format!("Cookie: {}={}", &c[1], mask(&c[2]))) }
            continue;
        }
        let mail = re!(r"(?im)^(?:PASS\s+(\S+)|\S+ LOGIN \S+ (\S+)|AUTH (?:PLAIN|LOGIN)\s*(\S*))\s*$");
        if let Some(c) = mail.captures(&text) {
            let secret = c.get(1).or(c.get(2)).or(c.get(3)).map(|m| m.as_str()).unwrap_or("");
            let what = match to.1 { 21 => "FTP", 110 => "POP3", 143 => "IMAP", 25 | 587 => "SMTP", _ => "" };
            tell("traffic.password", from.0, there, what.into(), format!("{what} {}", mask(secret)).trim().into());
        }
    }
    for (from, to, b) in &t.datagrams {
        if to.1 == 53 { if let Some(n) = name_asked(b) { places.entry(n).or_insert((from.0, format!("{}:53", to.0))); } } else if let Some(c) = community(b) { tell("traffic.snmp", from.0, format!("{}:{}", to.0, to.1), String::new(), format!("community {}", mask(&c))) }
    }
    for (ip, macs) in t.arp.iter().filter(|x| x.1.len() > 1) {
        let l: Vec<String> = macs.iter().map(|m| m.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(":")).collect();
        tell("traffic.arp-conflict", IpAddr::V4(*ip), ip.to_string(), String::new(), l.join(", "));
    }
    for ((from, to), ports) in t.asked.iter().filter(|x| x.1.len() >= 100) { tell("traffic.port-scan", *from, to.to_string(), from.to_string(), ports.len().to_string()) }
    for (name, (from, to)) in &places { if let Some(b) = bad.place(name) { tell("traffic.bad-address", *from, name.clone(), b.into(), format!("{name} ({to})")) } }
    let ends: BTreeSet<(IpAddr, IpAddr)> = t.streams.keys().map(|k| (k.0 .0, k.1 .0)).chain(t.asked.keys().copied()).collect();
    for (a, z) in ends { if let Some(b) = bad.place(&z.to_string()) { tell("traffic.bad-address", a, z.to_string(), b.into(), z.to_string()) } }
    out.into_values().map(|f| if matches!(f.rule.as_str(), "traffic.arp-conflict" | "traffic.port-scan") { f.confidence(Confidence::Medium) } else { f.confidence(Confidence::High) }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tcp(from: ([u8; 4], u16), to: ([u8; 4], u16), seq: u32, flags: u8, data: &[u8]) -> Vec<u8> {
        let mut p = vec![0u8; 12];
        p.extend([8, 0, 0x45, 0]);
        p.extend((40 + data.len() as u16).to_be_bytes());
        p.extend([0, 0, 0, 0, 64, 6, 0, 0]);
        p.extend(from.0); p.extend(to.0);
        p.extend(from.1.to_be_bytes()); p.extend(to.1.to_be_bytes());
        p.extend(seq.to_be_bytes()); p.extend([0, 0, 0, 0, 0x50, flags, 1, 0, 0, 0, 0, 0]);
        p.extend(data);
        p
    }
    const ME: [u8; 4] = [10, 0, 0, 5];
    const IT: [u8; 4] = [203, 0, 113, 9];
    fn rules(t: &Traffic, bad: &str) -> Vec<String> {
        judge(t, "a.pcap", &super::super::watch::indicators(bad)).into_iter().map(|f| f.rule).collect()
    }
    #[test]
    fn a_password_sent_in_pieces_out_of_order() {
        let mut t = Traffic::default();
        let all = b"POST /login HTTP/1.1\r\nHost: shop.example\r\nCookie: a=1; PHPSESSID=abcdef123456\r\n\r\nid=kim&password=Spring2024";
        t.add(1, &tcp((ME, 50000), (IT, 80), u32::MAX - 9, 0x18, &all[..40]));
        t.add(1, &tcp((ME, 50000), (IT, 80), 70, 0x18, &all[80..]));
        t.add(1, &tcp((ME, 50000), (IT, 80), 30, 0x18, &all[40..80]));
        t.add(1, &tcp((ME, 50000), (IT, 80), 30, 0x18, &all[40..80]));
        assert_eq!(rules(&t, ""), ["traffic.http", "traffic.password", "traffic.session"]);
        assert_eq!(rules(&t, "shop.example").len(), 4);
        assert_eq!(rules(&t, "203.0.113.9").len(), 4);
        let f = judge(&t, "a", &Bad::default());
        assert!(f.iter().all(|f| !f.evidence.contains("Spring2024") && !f.evidence.contains("abcdef123456")));
    }
    #[test]
    fn a_site_that_sends_people_on_to_https_is_fine() {
        let mut t = Traffic::default();
        t.add(1, &tcp((ME, 50000), (IT, 80), 1, 0x18, b"GET / HTTP/1.1\r\nHost: shop.example\r\n\r\n"));
        t.add(1, &tcp((IT, 80), (ME, 50000), 1, 0x18, b"HTTP/1.1 301 Moved\r\nLocation: https://shop.example/\r\n\r\n"));
        assert!(rules(&t, "").is_empty());
    }
    fn hello_of(version: u16, cipher: u16, modern: bool) -> Vec<u8> {
        let mut m = version.to_be_bytes().to_vec();
        m.extend([7; 32]); m.push(0); m.extend(cipher.to_be_bytes()); m.push(0);
        if modern { m.extend([0, 6, 0, 43, 0, 2, 3, 4]) }
        let mut b = vec![0x16, 3, 3];
        b.extend((m.len() as u16 + 4).to_be_bytes());
        b.extend([2, 0]); b.extend((m.len() as u16).to_be_bytes()); b.extend(m);
        b
    }
    #[test]
    fn old_encryption_is_seen() {
        assert_eq!(hello(&hello_of(0x0303, 0x1301, true)), Some(Hello::Server(0x0304, 0x1301)));
        let mut t = Traffic::default();
        t.add(1, &tcp((IT, 443), (ME, 50000), 1, 0x18, &hello_of(0x0301, 0x000a, false)));
        assert_eq!(rules(&t, ""), ["traffic.old-tls", "traffic.weak-cipher"]);
    }
    #[test]
    fn many_ports_and_other_protocols() {
        let mut t = Traffic::default();
        for p in 1..=120 { t.add(1, &tcp((ME, 40000), (IT, p), 1, 2, b"")) }
        t.add(1, &tcp((ME, 50001), (IT, 21), 1, 0x18, b"USER kim\r\nPASS Spring2024\r\n"));
        t.add(1, &tcp((ME, 50002), (IT, 23), 1, 0x18, b"kim\r\n"));
        assert_eq!(rules(&t, ""), ["traffic.password", "traffic.port-scan", "traffic.telnet"]);
        assert_eq!(community(b"\x30\x0e\x02\x01\x01\x04\x06public\xa0\x01\x00").as_deref(), Some("public"));
        assert_eq!(name_asked(b"\0\x01\x01\0\0\x01\0\0\0\0\0\0\x04evil\x07example\0\0\x01\0\x01").as_deref(), Some("evil.example"));
    }
    #[test]
    fn both_file_forms_and_broken_ones() {
        let p = tcp((ME, 1), (IT, 2), 1, 2, b"");
        let mut a = 0xa1b2_c3d4u32.to_le_bytes().to_vec();
        a.extend([2, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 1, 0, 0, 0]);
        a.extend([0; 8]); a.extend((p.len() as u32).to_le_bytes()); a.extend((p.len() as u32).to_le_bytes()); a.extend(&p);
        let mut n = 0;
        assert_eq!(packets(&a, |l, x| { n += x.len(); assert_eq!(l, 1) }), Some(1));
        assert_eq!(n, p.len());
        let mut g = vec![];
        let mut block = |kind: u32, body: &[u8]| { let mut b = body.to_vec(); while b.len() % 4 != 0 { b.push(0) } let n = (b.len() as u32 + 12).to_le_bytes(); g.extend(kind.to_le_bytes()); g.extend(n); g.extend(b); g.extend(n) };
        block(0x0a0d_0d0a, &[0x4d, 0x3c, 0x2b, 0x1a, 1, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255]);
        block(1, &[1, 0, 0, 0, 0, 0, 0, 0]);
        let mut e = vec![0; 12]; e.extend((p.len() as u32).to_le_bytes()); e.extend((p.len() as u32).to_le_bytes()); e.extend(&p);
        block(6, &e);
        assert_eq!(packets(&g, |_, x| assert_eq!(x, p)), Some(1));
        assert_eq!(packets(b"nothing like it", |_, _| {}), None);
        // Cut anywhere, nothing breaks.
        for l in 0..g.len() { let mut t = Traffic::default(); packets(&g[..l], |l, p| t.add(l, p)); }
        for l in 0..p.len() { Traffic::default().add(1, &p[..l]) }
        let h = hello_of(0x0301, 5, true);
        for l in 0..h.len() { hello(&h[..l]); }
    }
}
