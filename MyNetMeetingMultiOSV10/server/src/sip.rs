//! Joining by phone: a SIP server on UDP (default port 5060). A phone line comes in through a SIP
//! trunk (or a SIP phone calls directly) to `sip:<meeting code>*<passcode>@server`; a call without a
//! code is asked for it with tones and answers with the keypad (meeting code #, passcode #).
//!
//! The caller joins the meeting as a person of kind "phone". Their sound (G.711, RTP) goes as µ-law
//! pieces to one window of the meeting, the phone bridge (a host's, when there is one), which plays it
//! into the meeting and sends back what the meeting sounds like. On the keypad, *6 turns the caller's
//! microphone on and off and *9 raises or lowers the hand.

use crate::hub::Hub;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

// ───────── G.711

fn segment(v: i32, ends: &[i32; 8]) -> usize {
    ends.iter().position(|e| v <= *e).unwrap_or(8)
}

pub fn ulaw_encode(sample: i16) -> u8 {
    const ENDS: [i32; 8] = [0x3F, 0x7F, 0xFF, 0x1FF, 0x3FF, 0x7FF, 0xFFF, 0x1FFF];
    let mut v = i32::from(sample) >> 2;
    let mask: i32 = if v < 0 {
        v = -v;
        0x7F
    } else {
        0xFF
    };
    v = v.min(8159) + (0x84 >> 2);
    let seg = segment(v, &ENDS);
    if seg >= 8 {
        return (0x7F ^ mask) as u8;
    }
    ((((seg as i32) << 4) | ((v >> (seg + 1)) & 0x0F)) ^ mask) as u8
}

pub fn ulaw_decode(u: u8) -> i16 {
    let u = !u;
    let mut t = ((i32::from(u) & 0x0F) << 3) + 0x84;
    t <<= (u & 0x70) >> 4;
    (if u & 0x80 != 0 { 0x84 - t } else { t - 0x84 }) as i16
}

pub fn alaw_encode(sample: i16) -> u8 {
    const ENDS: [i32; 8] = [0x1F, 0x3F, 0x7F, 0xFF, 0x1FF, 0x3FF, 0x7FF, 0xFFF];
    let mut v = i32::from(sample) >> 3;
    let mask = if v >= 0 {
        0xD5
    } else {
        v = -v - 1;
        0x55
    };
    let seg = segment(v, &ENDS);
    if seg >= 8 {
        return (0x7F ^ mask) as u8;
    }
    let low = if seg < 2 { (v >> 1) & 0x0F } else { (v >> seg) & 0x0F };
    ((((seg as i32) << 4) | low) ^ mask) as u8
}

pub fn alaw_decode(a: u8) -> i16 {
    let a = a ^ 0x55;
    let mut t = (i32::from(a) & 0x0F) << 4;
    let seg = (a & 0x70) >> 4;
    match seg {
        0 => t += 8,
        1 => t += 0x108,
        _ => {
            t += 0x108;
            t <<= seg - 1;
        }
    }
    (if a & 0x80 != 0 { t } else { -t }) as i16
}

// ───────── SIP messages

#[derive(Debug, Default, Clone)]
pub struct Msg {
    pub first: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

const COMPACT: &[(&str, &str)] = &[("v", "via"), ("f", "from"), ("t", "to"), ("i", "call-id"), ("m", "contact"), ("l", "content-length"), ("c", "content-type")];

impl Msg {
    pub fn parse(data: &[u8]) -> Option<Msg> {
        let text = String::from_utf8_lossy(data);
        let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        let mut lines = head.split("\r\n");
        let first = lines.next()?.trim().to_string();
        if first.is_empty() {
            return None;
        }
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| {
                let k = k.trim().to_ascii_lowercase();
                let k = COMPACT.iter().find(|(c, _)| *c == k).map(|(_, f)| f.to_string()).unwrap_or(k);
                (k, v.trim().to_string())
            })
            .collect();
        Some(Msg { first, headers, body: body.to_string() })
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }

    pub fn all(&self, name: &str) -> Vec<&str> {
        self.headers.iter().filter(|(k, _)| k == name).map(|(_, v)| v.as_str()).collect()
    }

    pub fn method(&self) -> &str {
        if self.first.starts_with("SIP/") {
            ""
        } else {
            self.first.split_whitespace().next().unwrap_or("")
        }
    }

    pub fn uri(&self) -> &str {
        self.first.split_whitespace().nth(1).unwrap_or("")
    }

    pub fn cseq(&self) -> (u32, String) {
        let v = self.get("cseq").unwrap_or("");
        let mut it = v.split_whitespace();
        (it.next().and_then(|x| x.parse().ok()).unwrap_or(1), it.next().unwrap_or("").to_string())
    }
}

/// The user part of a SIP URI: sip:123*45@host → "123*45".
pub fn uri_user(uri: &str) -> String {
    let u = uri.trim().trim_start_matches('<');
    let u = u.split_once(':').map(|(_, r)| r).unwrap_or(u);
    let u = u.split(['@', ';', '>']).next().unwrap_or("");
    crate::http::url_decode(u)
}

/// What the call asked for: the meeting code (10 digits) and the passcode, when the address names them.
pub fn plan_of(user: &str) -> (Option<String>, Option<String>) {
    let (code, pass) = match user.split_once(['*', '#', ',']) {
        Some((c, p)) => (c, Some(p.to_string())),
        None => (user, None),
    };
    let digits: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() == 10 {
        (crate::model::normalize_code(&digits), pass.filter(|p| !p.is_empty()))
    } else {
        (None, None)
    }
}

/// The display name or number of the caller, for the people list: "Phone ···1234".
pub fn caller_name(from: &str) -> String {
    let display = from.split('<').next().unwrap_or("").trim().trim_matches('"').trim();
    if !display.is_empty() && from.contains('<') {
        return display.chars().take(40).collect();
    }
    let user = uri_user(from.split(';').next().unwrap_or(from));
    let digits: String = user.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() >= 4 {
        format!("Phone ···{}", &digits[digits.len() - 4..])
    } else {
        "Phone".into()
    }
}

pub struct Sdp {
    pub addr: Option<SocketAddr>,
    pub payloads: Vec<u8>,
    pub dtmf: Option<u8>,
}

pub fn parse_sdp(body: &str) -> Sdp {
    let mut ip: Option<IpAddr> = None;
    let mut port = 0u16;
    let mut payloads = Vec::new();
    let mut dtmf = None;
    for line in body.lines() {
        let line = line.trim();
        if let Some(c) = line.strip_prefix("c=IN IP4 ").or_else(|| line.strip_prefix("c=IN IP6 ")) {
            ip = c.split('/').next().and_then(|x| x.trim().parse().ok()).or(ip);
        } else if let Some(m) = line.strip_prefix("m=audio ") {
            let mut it = m.split_whitespace();
            port = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
            it.next();
            payloads = it.filter_map(|x| x.parse().ok()).collect();
        } else if let Some(a) = line.strip_prefix("a=rtpmap:") {
            if let Some((pt, name)) = a.split_once(' ') {
                if name.to_ascii_lowercase().starts_with("telephone-event") {
                    dtmf = pt.parse().ok();
                }
            }
        }
    }
    Sdp { addr: ip.filter(|_| port > 0).map(|ip| SocketAddr::new(ip, port)), payloads, dtmf }
}

// ───────── the server

struct Call {
    events: Sender<CallEvent>,
    ended: Arc<AtomicBool>,
    response: Vec<u8>,
    to: SocketAddr,
    acked: Arc<AtomicBool>,
    sent_at: Instant,
    resend: u32,
}

enum CallEvent {
    Bye,
}

/// This computer's address as seen from `peer` (the route the system would take; nothing is sent).
fn local_ip_for(peer: SocketAddr) -> IpAddr {
    let any: SocketAddr = if peer.is_ipv4() { "0.0.0.0:0".parse().unwrap() } else { "[::]:0".parse().unwrap() };
    UdpSocket::bind(any).and_then(|s| s.connect(peer).and_then(|_| s.local_addr())).map(|a| a.ip()).unwrap_or(peer.ip())
}

/// A socket for a call's sound: a port in the settings' range, or any free port.
fn rtp_socket(local: IpAddr, min: u16, max: u16) -> std::io::Result<UdpSocket> {
    let any: IpAddr = if local.is_ipv4() { "0.0.0.0".parse().unwrap() } else { "::".parse().unwrap() };
    if min == 0 || max <= min {
        return UdpSocket::bind(SocketAddr::new(any, 0));
    }
    // RTP ports are even (RFC 3550); start somewhere in the range so calls spread out.
    let span = u32::from(max - min) + 1;
    let first = rand::random::<u32>() % span;
    for i in 0..span {
        let port = min + ((first + i) % span) as u16;
        if port % 2 == 1 {
            continue;
        }
        if let Ok(sock) = UdpSocket::bind(SocketAddr::new(any, port)) {
            return Ok(sock);
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AddrInUse, "no free RTP port in the range"))
}

fn response(req: &Msg, code: u16, reason: &str, to_tag: &str, contact: &str, extra: &str, body: &str) -> Vec<u8> {
    let mut out = format!("SIP/2.0 {code} {reason}\r\n");
    for via in req.all("via") {
        out.push_str(&format!("Via: {via}\r\n"));
    }
    out.push_str(&format!("From: {}\r\n", req.get("from").unwrap_or("")));
    let to = req.get("to").unwrap_or("");
    if to.contains(";tag=") || to_tag.is_empty() {
        out.push_str(&format!("To: {to}\r\n"));
    } else {
        out.push_str(&format!("To: {to};tag={to_tag}\r\n"));
    }
    out.push_str(&format!("Call-ID: {}\r\nCSeq: {}\r\n", req.get("call-id").unwrap_or(""), req.get("cseq").unwrap_or("")));
    if !contact.is_empty() {
        out.push_str(&format!("Contact: <{contact}>\r\n"));
    }
    out.push_str("Server: MyNetMeetingServer\r\nAllow: INVITE, ACK, BYE, CANCEL, OPTIONS\r\n");
    out.push_str(extra);
    if body.is_empty() {
        out.push_str("Content-Length: 0\r\n\r\n");
    } else {
        out.push_str(&format!("Content-Type: application/sdp\r\nContent-Length: {}\r\n\r\n{body}", body.len()));
    }
    out.into_bytes()
}

fn tag() -> String {
    crate::config::new_salt()[..10].to_string()
}

/// Answers SIP on `sock` until the program ends.
/// Answers calls until the server's sockets change (`generation`); calls under way go on.
pub fn run_sip(hub: Arc<Hub>, sock: UdpSocket, generation: u64) {
    let _ = sock.set_read_timeout(Some(Duration::from_millis(100)));
    let mut calls: HashMap<String, Call> = HashMap::new();
    let mut buf = vec![0u8; 65536];
    let local_port = sock.local_addr().map(|a| a.port()).unwrap_or(5060);
    while hub.generation.load(Ordering::SeqCst) == generation {
        // 200 OK again until the ACK comes (a lost answer on UDP).
        let now = Instant::now();
        let mut gone = Vec::new();
        for (id, c) in calls.iter_mut() {
            if c.acked.load(Ordering::Relaxed) || c.response.is_empty() {
                continue;
            }
            let wait = Duration::from_millis(500 * (1u64 << c.resend.min(3)));
            if now.duration_since(c.sent_at) >= wait {
                if c.resend >= 7 {
                    let _ = c.events.send(CallEvent::Bye);
                    gone.push(id.clone());
                    continue;
                }
                let _ = sock.send_to(&c.response, c.to);
                c.resend += 1;
                c.sent_at = now;
            }
        }
        for id in gone {
            calls.remove(&id);
        }
        // Calls whose line has hung up.
        calls.retain(|_, c| !c.ended.load(Ordering::Relaxed));
        let (n, from) = match sock.recv_from(&mut buf) {
            Ok(x) => x,
            Err(_) => continue,
        };
        let Some(req) = Msg::parse(&buf[..n]) else { continue };
        let method = req.method().to_string();
        if method.is_empty() {
            continue; // a response (to our BYE)
        }
        let call_id = req.get("call-id").unwrap_or("").to_string();
        let local = local_ip_for(from);
        // Behind NAT the settings name the public address phones must send to.
        let public: IpAddr = hub.cfg().sip_address.parse().ok().filter(|a: &IpAddr| a.is_ipv4() == local.is_ipv4()).unwrap_or(local);
        let contact = format!("sip:meet@{}", SocketAddr::new(public, local_port));
        match method.as_str() {
            "INVITE" => {
                if let Some(c) = calls.get(&call_id) {
                    // A retransmission, or a re-INVITE (hold, a new address): the same answer.
                    let _ = sock.send_to(&c.response, from);
                    continue;
                }
                let _ = sock.send_to(&response(&req, 100, "Trying", "", "", "", ""), from);
                let sdp = parse_sdp(&req.body);
                let Some(remote) = sdp.addr else {
                    let _ = sock.send_to(&response(&req, 488, "Not Acceptable Here", &tag(), "", "", ""), from);
                    continue;
                };
                let Some(&pt) = sdp.payloads.iter().find(|p| **p == 0 || **p == 8) else {
                    let _ = sock.send_to(&response(&req, 488, "Not Acceptable Here", &tag(), "", "", ""), from);
                    continue;
                };
                let cfg = hub.cfg();
                let Ok(rtp) = rtp_socket(local, cfg.rtp_port_min, cfg.rtp_port_max) else {
                    let _ = sock.send_to(&response(&req, 503, "Service Unavailable", &tag(), "", "", ""), from);
                    continue;
                };
                let rtp_port = rtp.local_addr().map(|a| a.port()).unwrap_or(0);
                let dtmf = sdp.dtmf.unwrap_or(101);
                let ip_kind = if public.is_ipv4() { "IP4" } else { "IP6" };
                let codec = if pt == 0 { "PCMU" } else { "PCMA" };
                let session = crate::config::now_ms() / 1000;
                let body = format!(
                    "v=0\r\no=MyNetMeeting {session} 1 IN {ip_kind} {public}\r\ns=MyNetMeeting\r\nc=IN {ip_kind} {public}\r\nt=0 0\r\nm=audio {rtp_port} RTP/AVP {pt} {dtmf}\r\na=rtpmap:{pt} {codec}/8000\r\na=rtpmap:{dtmf} telephone-event/8000\r\na=fmtp:{dtmf} 0-15\r\na=ptime:20\r\na=sendrecv\r\n"
                );
                let to_tag = tag();
                let answer = response(&req, 200, "OK", &to_tag, &contact, "", &body);
                let _ = sock.send_to(&answer, from);
                let (etx, erx) = channel();
                let acked = Arc::new(AtomicBool::new(false));
                // What a BYE from this side needs: the dialog with From and To the other way round.
                let remote_contact = req.get("contact").map(|c| c.trim_start_matches('<').split('>').next().unwrap_or("").to_string()).filter(|c| !c.is_empty()).unwrap_or_else(|| format!("sip:{from}"));
                let to_hdr = req.get("to").unwrap_or("").to_string();
                let dialog = Dialog {
                    sock: sock.try_clone().ok(),
                    peer: from,
                    call_id: call_id.clone(),
                    from: format!("{to_hdr};tag={to_tag}"),
                    to: req.get("from").unwrap_or("").to_string(),
                    target: remote_contact,
                    via_host: SocketAddr::new(public, local_port).to_string(),
                    contact: contact.clone(),
                };
                let (code, pass) = plan_of(&uri_user(req.uri()));
                let name = caller_name(req.get("from").unwrap_or(""));
                let h = hub.clone();
                let a = acked.clone();
                let ended = Arc::new(AtomicBool::new(false));
                let e = ended.clone();
                std::thread::spawn(move || {
                    let line = Line { hub: h, rtp, remote, pt, dtmf, events: erx, dialog, acked: a };
                    line.run(code, pass, name, from.ip().to_string());
                    e.store(true, Ordering::Relaxed);
                });
                hub.log.info(format!("Phone call from {from} ({})", req.get("from").unwrap_or("")));
                calls.insert(call_id, Call { events: etx, ended, response: answer, to: from, acked, sent_at: Instant::now(), resend: 0 });
            }
            "ACK" => {
                if let Some(c) = calls.get(&call_id) {
                    c.acked.store(true, Ordering::Relaxed);
                }
            }
            "BYE" | "CANCEL" => {
                let _ = sock.send_to(&response(&req, 200, "OK", "", "", "", ""), from);
                if let Some(c) = calls.remove(&call_id) {
                    let _ = c.events.send(CallEvent::Bye);
                }
            }
            "OPTIONS" | "REGISTER" => {
                let _ = sock.send_to(&response(&req, 200, "OK", &tag(), &contact, if method == "REGISTER" { "Expires: 3600\r\n" } else { "" }, ""), from);
            }
            _ => {
                let _ = sock.send_to(&response(&req, 405, "Method Not Allowed", &tag(), "", "", ""), from);
            }
        }
    }
}

struct Dialog {
    sock: Option<UdpSocket>,
    peer: SocketAddr,
    call_id: String,
    from: String,
    to: String,
    target: String,
    via_host: String,
    contact: String,
}

impl Dialog {
    fn bye(&self) {
        let Some(sock) = &self.sock else { return };
        let msg = format!(
            "BYE {} SIP/2.0\r\nVia: SIP/2.0/UDP {};branch=z9hG4bK{}\r\nMax-Forwards: 70\r\nFrom: {}\r\nTo: {}\r\nCall-ID: {}\r\nCSeq: 2 BYE\r\nContact: <{}>\r\nContent-Length: 0\r\n\r\n",
            self.target, self.via_host, tag(), self.from, self.to, self.call_id, self.contact
        );
        let _ = sock.send_to(msg.as_bytes(), self.peer);
    }
}

// ───────── one call

/// Tones the caller hears (8 kHz samples).
pub fn tone(parts: &[(f32, u32)]) -> Vec<i16> {
    let mut out = Vec::new();
    for &(freq, ms) in parts {
        let n = (ms * 8) as usize;
        for i in 0..n {
            let fade = ((i.min(n - i)) as f32 / 80.0).min(1.0);
            let v = if freq > 0.0 { (2.0 * std::f32::consts::PI * freq * i as f32 / 8000.0).sin() * 9000.0 * fade } else { 0.0 };
            out.push(v as i16);
        }
    }
    out
}

fn prompt_code() -> Vec<i16> {
    tone(&[(660.0, 150), (0.0, 100), (660.0, 150), (0.0, 400)])
}
fn prompt_passcode() -> Vec<i16> {
    tone(&[(660.0, 120), (0.0, 80), (660.0, 120), (0.0, 80), (880.0, 200), (0.0, 400)])
}
fn joined_tone() -> Vec<i16> {
    tone(&[(523.0, 120), (659.0, 120), (784.0, 200)])
}
fn error_tone() -> Vec<i16> {
    tone(&[(300.0, 500), (0.0, 300)])
}
fn toggle_tone(on: bool) -> Vec<i16> {
    if on {
        tone(&[(600.0, 80), (900.0, 120)])
    } else {
        tone(&[(900.0, 80), (600.0, 120)])
    }
}

#[derive(PartialEq, Eq, Clone, Copy, Debug)]
enum Phase {
    AskCode,
    AskPasscode,
    Joining,
    Waiting,
    In,
    Done,
}

struct Line {
    hub: Arc<Hub>,
    rtp: UdpSocket,
    remote: SocketAddr,
    pt: u8,
    dtmf: u8,
    events: Receiver<CallEvent>,
    dialog: Dialog,
    acked: Arc<AtomicBool>,
}

impl Line {
    fn run(self, code: Option<String>, pass: Option<String>, name: String, address: String) {
        let _ = self.rtp.set_read_timeout(Some(Duration::from_millis(5)));
        let (tx, rx) = channel::<String>();
        let id = self.hub.connect(address, tx);
        self.hub.message(id, &json!({ "t": "hello", "name": name, "device": "phone" }).to_string());
        let mut phase = Phase::AskCode;
        let mut code = code;
        let mut pass = pass;
        let mut digits = String::new();
        let mut tries = 0;
        let mut out: std::collections::VecDeque<i16> = std::collections::VecDeque::new();
        let mut meeting: std::collections::VecDeque<i16> = std::collections::VecDeque::new();
        let join = |code: &str, pass: &str| {
            self.hub.message(id, &json!({ "t": "join", "code": code, "passcode": pass, "name": name, "audio": true, "video": false }).to_string());
        };
        if let Some(c) = &code {
            join(c, pass.as_deref().unwrap_or(""));
            phase = Phase::Joining;
        } else {
            out.extend(prompt_code());
        }
        let mut audio = false;
        let mut hand = false;
        let mut speaking = false;
        let mut loud_at = Instant::now() - Duration::from_secs(5);
        let mut seq: u16 = rand::random();
        let mut ts: u32 = rand::random();
        let ssrc: u32 = rand::random();
        let mut last_dtmf_ts: Option<u32> = None;
        let mut last_rtp = Instant::now();
        let mut next = Instant::now();
        let mut buf = [0u8; 2048];
        let mut pending: Vec<u8> = Vec::new();
        let mut hangup_after: Option<Instant> = None;
        let b64 = base64::engine::general_purpose::STANDARD;
        'call: loop {
            if self.events.try_recv().is_ok() {
                phase = Phase::Done;
                break 'call;
            }
            // From the caller.
            while let Ok((n, from)) = self.rtp.recv_from(&mut buf) {
                if from.ip() != self.remote.ip() || n < 12 {
                    continue;
                }
                last_rtp = Instant::now();
                let cc = (buf[0] & 0x0F) as usize;
                let ext = buf[0] & 0x10 != 0;
                let pt = buf[1] & 0x7F;
                let rtp_ts = u32::from_be_bytes([buf[4], buf[5], buf[6], buf[7]]);
                let mut start = 12 + cc * 4;
                if ext && n >= start + 4 {
                    start += 4 + 4 * u16::from_be_bytes([buf[start + 2], buf[start + 3]]) as usize;
                }
                if start >= n {
                    continue;
                }
                let payload = &buf[start..n];
                if pt == self.dtmf {
                    // RFC 4733: an event ends with the E bit; the same event repeats its end.
                    if payload.len() >= 4 && payload[1] & 0x80 != 0 && last_dtmf_ts != Some(rtp_ts) {
                        last_dtmf_ts = Some(rtp_ts);
                        let key = match payload[0] {
                            d @ 0..=9 => (b'0' + d) as char,
                            10 => '*',
                            11 => '#',
                            _ => continue,
                        };
                        digits.push(key);
                        match phase {
                            Phase::AskCode => {
                                let only: String = digits.chars().filter(|c| c.is_ascii_digit()).collect();
                                if key == '#' || only.len() >= 10 {
                                    match crate::model::normalize_code(&only) {
                                        Some(c) => {
                                            code = Some(c.clone());
                                            join(&c, pass.as_deref().unwrap_or(""));
                                            phase = Phase::Joining;
                                        }
                                        None => {
                                            out.extend(error_tone());
                                            out.extend(prompt_code());
                                        }
                                    }
                                    digits.clear();
                                }
                            }
                            Phase::AskPasscode if key == '#' => {
                                let p: String = digits.trim_end_matches('#').to_string();
                                pass = Some(p.clone());
                                join(code.as_deref().unwrap_or(""), &p);
                                phase = Phase::Joining;
                                digits.clear();
                            }
                            Phase::In => {
                                if digits.ends_with("*6") {
                                    self.hub.message(id, &json!({ "t": "state", "audio": !audio }).to_string());
                                    digits.clear();
                                } else if digits.ends_with("*9") {
                                    self.hub.message(id, &json!({ "t": "state", "hand": !hand }).to_string());
                                    digits.clear();
                                } else if digits.len() > 8 {
                                    digits.clear();
                                }
                            }
                            _ => {}
                        }
                    }
                    continue;
                }
                if pt != self.pt || phase != Phase::In {
                    continue;
                }
                let samples: Vec<i16> = payload.iter().map(|b| if self.pt == 0 { ulaw_decode(*b) } else { alaw_decode(*b) }).collect();
                let rms = (samples.iter().map(|s| f64::from(*s) * f64::from(*s)).sum::<f64>() / samples.len().max(1) as f64).sqrt();
                if audio {
                    if rms > 900.0 {
                        loud_at = Instant::now();
                    }
                    let now_speaking = loud_at.elapsed() < Duration::from_millis(600);
                    if now_speaking != speaking {
                        speaking = now_speaking;
                        let level = (rms / 8000.0).min(1.0);
                        self.hub.message(id, &json!({ "t": "state", "speaking": speaking, "level": (level * 100.0).round() / 100.0 }).to_string());
                    }
                    pending.extend(samples.iter().map(|s| ulaw_encode(*s)));
                    if pending.len() >= 160 {
                        self.hub.phone_audio(id, &b64.encode(&pending));
                        pending.clear();
                    }
                } else if speaking {
                    speaking = false;
                    self.hub.message(id, &json!({ "t": "state", "speaking": false }).to_string());
                }
            }
            // From the meeting.
            for text in rx.try_iter() {
                let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
                let kind = v.get("t").and_then(|x| x.as_str()).unwrap_or("");
                let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
                match kind {
                    "phoneOut" => {
                        if let Ok(bytes) = b64.decode(s("d")) {
                            meeting.extend(bytes.iter().map(|b| ulaw_decode(*b)));
                            // At most 300 ms behind: older sound goes.
                            while meeting.len() > 2400 {
                                meeting.pop_front();
                            }
                        }
                    }
                    "joined" => {
                        if phase != Phase::In {
                            out.extend(joined_tone());
                        }
                        phase = Phase::In;
                        audio = v.pointer("/self/audio").and_then(|x| x.as_bool()).unwrap_or(false);
                    }
                    "waiting" => phase = Phase::Waiting,
                    "participant" => {
                        if v.pointer("/p/id").and_then(|x| x.as_u64()) == Some(id) {
                            let now_audio = v.pointer("/p/audio").and_then(|x| x.as_bool()).unwrap_or(false);
                            if now_audio != audio && phase == Phase::In {
                                out.extend(toggle_tone(now_audio));
                            }
                            audio = now_audio;
                            hand = v.pointer("/p/handAt").and_then(|x| x.as_u64()).unwrap_or(0) > 0;
                        }
                    }
                    "error" => {
                        let code_err = s("code");
                        match code_err.as_str() {
                            "meeting.passcodeNeeded" | "meeting.wrongPasscode" => {
                                if code_err == "meeting.wrongPasscode" {
                                    out.extend(error_tone());
                                    tries += 1;
                                }
                                phase = Phase::AskPasscode;
                                digits.clear();
                                out.extend(prompt_passcode());
                            }
                            "meeting.notFound" | "meeting.badCode" => {
                                tries += 1;
                                out.extend(error_tone());
                                phase = Phase::AskCode;
                                code = None;
                                digits.clear();
                                out.extend(prompt_code());
                            }
                            "audio.hostMuted" | "audio.notAllowed" => out.extend(error_tone()),
                            c if c.starts_with("meeting.") => {
                                out.extend(error_tone());
                                hangup_after = Some(Instant::now() + Duration::from_millis(1200));
                            }
                            _ => {}
                        }
                        if tries >= 3 {
                            hangup_after = Some(Instant::now() + Duration::from_millis(1200));
                        }
                    }
                    "forced" => match s("action").as_str() {
                        "removed" | "denied" | "ended" | "timeUp" | "removedByServer" => {
                            out.extend(error_tone());
                            hangup_after = Some(Instant::now() + Duration::from_millis(900));
                        }
                        "toWaiting" => phase = Phase::Waiting,
                        "mute" => audio = false,
                        _ => {}
                    },
                    _ => {}
                }
            }
            if hangup_after.is_some_and(|t| Instant::now() >= t) {
                break 'call;
            }
            // No sound from the caller for a minute (and the call was answered): the line is gone.
            if last_rtp.elapsed() > Duration::from_secs(60) && self.acked.load(Ordering::Relaxed) {
                break 'call;
            }
            // To the caller, every 20 ms.
            let now = Instant::now();
            if now >= next {
                next += Duration::from_millis(20);
                if now > next + Duration::from_millis(200) {
                    next = now + Duration::from_millis(20);
                }
                let mut frame = [0u8; 172];
                frame[0] = 0x80;
                frame[1] = self.pt;
                frame[2..4].copy_from_slice(&seq.to_be_bytes());
                frame[4..8].copy_from_slice(&ts.to_be_bytes());
                frame[8..12].copy_from_slice(&ssrc.to_be_bytes());
                for b in frame[12..].iter_mut() {
                    let s = out.pop_front().map(|t| t.saturating_add(meeting.pop_front().unwrap_or(0) / 2)).or_else(|| if phase == Phase::In { meeting.pop_front() } else { None }).unwrap_or(0);
                    *b = if self.pt == 0 { ulaw_encode(s) } else { alaw_encode(s) };
                }
                let _ = self.rtp.send_to(&frame, self.remote);
                seq = seq.wrapping_add(1);
                ts = ts.wrapping_add(160);
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        if phase != Phase::Done {
            self.dialog.bye();
        }
        self.hub.disconnect(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn g711_round_trips_closely() {
        for s in [-32000i16, -8000, -1000, -100, -1, 0, 1, 100, 1000, 8000, 32000] {
            let u = ulaw_decode(ulaw_encode(s));
            let a = alaw_decode(alaw_encode(s));
            let tol = (i32::from(s).abs() / 16).max(16);
            assert!((i32::from(u) - i32::from(s)).abs() <= tol, "µ-law {s} → {u}");
            assert!((i32::from(a) - i32::from(s)).abs() <= tol, "A-law {s} → {a}");
        }
        assert_eq!(ulaw_encode(0), 0xFF, "silence in µ-law");
        assert_eq!(alaw_encode(0), 0xD5, "silence in A-law");
    }

    #[test]
    fn sip_messages_and_addresses() {
        let raw = "INVITE sip:1234567890*4321@10.0.0.2:5060 SIP/2.0\r\nv: SIP/2.0/UDP 10.0.0.9:5070;branch=z9hG4bK1\r\nf: \"Kim\" <sip:01012345678@10.0.0.9>;tag=a\r\nt: <sip:1234567890@10.0.0.2>\r\ni: abc@10.0.0.9\r\nCSeq: 1 INVITE\r\nContent-Length: 10\r\n\r\nv=0\r\nc=IN IP4 10.0.0.9\r\nm=audio 4000 RTP/AVP 8 0 101\r\na=rtpmap:101 telephone-event/8000\r\n";
        let m = Msg::parse(raw.as_bytes()).unwrap();
        assert_eq!((m.method(), m.get("call-id"), m.cseq().1.as_str()), ("INVITE", Some("abc@10.0.0.9"), "INVITE"));
        assert_eq!(plan_of(&uri_user(m.uri())), (Some("123-4567-890".into()), Some("4321".into())));
        assert_eq!(plan_of("meet"), (None, None));
        assert_eq!(caller_name(m.get("from").unwrap()), "Kim");
        assert_eq!(caller_name("<sip:01012345678@x>;tag=1"), "Phone ···5678");
        let sdp = parse_sdp(&m.body);
        assert_eq!((sdp.addr, sdp.payloads.clone(), sdp.dtmf), (Some("10.0.0.9:4000".parse().unwrap()), vec![8, 0, 101], Some(101)));
        let r = String::from_utf8(response(&m, 200, "OK", "xyz", "sip:meet@10.0.0.2:5060", "", "v=0\r\n")).unwrap();
        assert!(r.starts_with("SIP/2.0 200 OK\r\nVia: SIP/2.0/UDP 10.0.0.9:5070;branch=z9hG4bK1\r\n"), "{r}");
        assert!(r.contains("To: <sip:1234567890@10.0.0.2>;tag=xyz\r\n") && r.contains("Content-Length: 5\r\n\r\nv=0\r\n"), "{r}");
    }
}
