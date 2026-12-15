//! Joining by phone: a SIP server on UDP (default port 5060). A phone line comes in through a SIP
//! trunk (or a SIP phone calls directly) to `sip:<meeting code>*<passcode>@server`; a call without a
//! code is asked for it with tones and answers with the keypad (meeting code #, passcode #).
//!
//! The caller joins the meeting as a person of kind "phone". Their sound (G.711, RTP) goes as µ-law
//! pieces to one window of the meeting, the phone bridge (a host's, when there is one), which plays it
//! into the meeting and sends back what the meeting sounds like. On the keypad, *6 turns the caller's
//! microphone on and off and *9 raises or lowers the hand.
//!
//! A room system that offers H.264 video gets a video line as well (sipvideo.rs): its camera goes to
//! everyone in the meeting, and it sees the meeting's active speaker.

use crate::hub::Hub;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs, UdpSocket};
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

// ───────── calling out

/// A call a host asked the server to place (hub.rs `dialOut`).
pub struct Dial {
    pub number: String,
    pub name: String,
    pub code: String,
    /// What lets the answered line straight into the meeting (State::dial_keys).
    pub key: String,
    /// The connection that asked (told how the call goes).
    pub by: u64,
}

/// host or host:port (a name, an IPv4 address or [IPv6]).
pub fn valid_host_port(x: &str) -> bool {
    let (host, port) = if let Some(rest) = x.strip_prefix('[') {
        let Some((h, after)) = rest.split_once(']') else { return false };
        if h.parse::<std::net::Ipv6Addr>().is_err() {
            return false;
        }
        (h, after.strip_prefix(':'))
    } else {
        match x.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (x, None),
        }
    };
    let host_ok = !host.is_empty() && host.len() <= 253 && (host.parse::<IpAddr>().is_ok() || host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'));
    let port_ok = port.is_none_or(|p| p.parse::<u16>().is_ok_and(|n| n > 0));
    host_ok && port_ok
}

/// Where a call goes: (the request URI, host[:port] to send to). A phone number goes through the
/// trunk; a SIP address (user@host[:port], with or without "sip:") goes straight there.
pub fn dial_target(number: &str, trunk: &str) -> Option<(String, String)> {
    let n = number.trim();
    let n = n.strip_prefix("sip:").unwrap_or(n);
    let user_ok = |u: &str| !u.is_empty() && u.len() <= 64 && u.chars().all(|c| c.is_ascii_alphanumeric() || "+*#._-".contains(c));
    if let Some((user, host)) = n.split_once('@') {
        return (user_ok(user) && valid_host_port(host)).then(|| (format!("sip:{user}@{host}"), host.to_string()));
    }
    let digits: String = n.chars().filter(|c| !matches!(c, ' ' | '-' | '(' | ')' | '.')).collect();
    let ok = (3..=32).contains(&digits.len()) && digits.chars().enumerate().all(|(i, c)| c.is_ascii_digit() || c == '*' || c == '#' || (c == '+' && i == 0));
    (ok && !trunk.is_empty()).then(|| (format!("sip:{digits}@{trunk}"), trunk.to_string()))
}

/// A call placed and not answered yet.
struct Outgoing {
    dial: Dial,
    invite: Vec<u8>,
    to: SocketAddr,
    uri: String,
    from_hdr: String,
    via: String,
    contact: String,
    rtp: Option<UdpSocket>,
    video: Option<UdpSocket>,
    started: Instant,
    sent_at: Instant,
    resend: u32,
    provisional: bool,
    ringing: bool,
}

fn status_of(msg: &Msg) -> u16 {
    msg.first.split_whitespace().nth(1).and_then(|x| x.parse().ok()).unwrap_or(0)
}

/// ACK for an answer to our INVITE (a 2xx: a new transaction to the contact; otherwise the same branch).
fn ack_for(o: &Outgoing, resp: &Msg, target: &str, new_branch: bool) -> Vec<u8> {
    let via = if new_branch { format!("SIP/2.0/UDP {};branch=z9hG4bK{};rport", o.via, tag()) } else { resp.get("via").unwrap_or("").to_string() };
    format!(
        "ACK {target} SIP/2.0\r\nVia: {via}\r\nMax-Forwards: 70\r\nFrom: {}\r\nTo: {}\r\nCall-ID: {}\r\nCSeq: 1 ACK\r\nContent-Length: 0\r\n\r\n",
        o.from_hdr,
        resp.get("to").unwrap_or(""),
        resp.get("call-id").unwrap_or("")
    )
    .into_bytes()
}

/// Places the call: an INVITE offering G.711 and keypad events from a new sound socket.
fn place_call(hub: &Hub, sock: &UdpSocket, local_port: u16, d: Dial) -> Result<(String, Outgoing), (Dial, &'static str)> {
    let cfg = hub.cfg();
    let Some((uri, host)) = dial_target(&d.number, &cfg.sip_trunk) else { return Err((d, "badNumber")) };
    // host, host:port, [v6] or [v6]:port: the SIP port when none is given.
    let has_port = if host.starts_with('[') { !host.ends_with(']') } else { host.contains(':') };
    let with_port = if has_port { host.clone() } else { format!("{host}:5060") };
    let Some(to) = with_port.to_socket_addrs().ok().and_then(|mut a| a.next()) else { return Err((d, "unknownHost")) };
    let local = local_ip_for(to);
    let public: IpAddr = cfg.sip_address.parse().ok().filter(|a: &IpAddr| a.is_ipv4() == local.is_ipv4()).unwrap_or(local);
    let Ok(rtp) = rtp_socket(local, cfg.rtp_port_min, cfg.rtp_port_max) else { return Err((d, "noPort")) };
    let rtp_port = rtp.local_addr().map(|a| a.port()).unwrap_or(0);
    // Video too, for a room system that answers with H.264.
    let video = rtp_socket(local, cfg.rtp_port_min, cfg.rtp_port_max).ok();
    let ip_kind = if public.is_ipv4() { "IP4" } else { "IP6" };
    let session = crate::config::now_ms() / 1000;
    let mut body = format!(
        "v=0\r\no=MyNetMeetingServer {session} 1 IN {ip_kind} {public}\r\ns=MyNetMeetingServer\r\nc=IN {ip_kind} {public}\r\nt=0 0\r\nm=audio {rtp_port} RTP/AVP 0 8 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:8 PCMA/8000\r\na=rtpmap:101 telephone-event/8000\r\na=fmtp:101 0-15\r\na=ptime:20\r\na=sendrecv\r\n"
    );
    if let Some(v) = &video {
        body.push_str(&crate::sipvideo::video_section(v.local_addr().map(|a| a.port()).unwrap_or(0), 96));
    }
    let me = SocketAddr::new(public, local_port).to_string();
    let call_id = format!("{}{}@{}", tag(), tag(), public);
    let from_hdr = format!("\"MyNetMeetingServer\" <sip:meet@{me}>;tag={}", tag());
    let contact = format!("sip:meet@{me}");
    let invite = format!(
        "INVITE {uri} SIP/2.0\r\nVia: SIP/2.0/UDP {me};branch=z9hG4bK{};rport\r\nMax-Forwards: 70\r\nFrom: {from_hdr}\r\nTo: <{uri}>\r\nCall-ID: {call_id}\r\nCSeq: 1 INVITE\r\nContact: <{contact}>\r\nUser-Agent: MyNetMeetingServer\r\nAllow: INVITE, ACK, BYE, CANCEL, OPTIONS\r\nContent-Type: application/sdp\r\nContent-Length: {}\r\n\r\n{body}",
        tag(),
        body.len()
    )
    .into_bytes();
    let _ = sock.send_to(&invite, to);
    let now = Instant::now();
    Ok((call_id, Outgoing { dial: d, invite, to, uri, from_hdr, via: me, contact, rtp: Some(rtp), video, started: now, sent_at: now, resend: 0, provisional: false, ringing: false }))
}

/// CANCEL for a call not answered (the same branch as the INVITE).
fn cancel_for(o: &Outgoing) -> Vec<u8> {
    let inv = Msg::parse(&o.invite);
    let via = inv.as_ref().and_then(|m| m.get("via").map(str::to_string)).unwrap_or_default();
    let call_id = inv.as_ref().and_then(|m| m.get("call-id").map(str::to_string)).unwrap_or_default();
    format!(
        "CANCEL {} SIP/2.0\r\nVia: {via}\r\nMax-Forwards: 70\r\nFrom: {}\r\nTo: <{}>\r\nCall-ID: {call_id}\r\nCSeq: 1 CANCEL\r\nContent-Length: 0\r\n\r\n",
        o.uri, o.from_hdr, o.uri
    )
    .into_bytes()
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

pub(crate) enum CallEvent {
    Bye,
}

/// How a line hangs up from this side: a SIP BYE, or a word to the call's signalling thread.
pub(crate) enum Hangup {
    Sip(Dialog),
    Signal(Sender<()>),
}

impl Hangup {
    fn bye(&self) {
        match self {
            Hangup::Sip(d) => d.bye(),
            Hangup::Signal(tx) => {
                let _ = tx.send(());
            }
        }
    }
}

/// This computer's address as seen from `peer` (the route the system would take; nothing is sent).
pub(crate) fn local_ip_for(peer: SocketAddr) -> IpAddr {
    let any: SocketAddr = if peer.is_ipv4() { "0.0.0.0:0".parse().unwrap() } else { "[::]:0".parse().unwrap() };
    UdpSocket::bind(any).and_then(|s| s.connect(peer).and_then(|_| s.local_addr())).map(|a| a.ip()).unwrap_or(peer.ip())
}

/// A socket for a call's sound: a port in the settings' range, or any free port.
pub(crate) fn rtp_socket(local: IpAddr, min: u16, max: u16) -> std::io::Result<UdpSocket> {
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
    let (dial_tx, dial_rx) = channel::<Dial>();
    *hub.sip_dial.lock().unwrap() = Some(dial_tx);
    let mut outgoing: HashMap<String, Outgoing> = HashMap::new();
    // The ACK of each answered call we placed: sent again when the 200 OK comes again.
    let mut acks: HashMap<String, (Vec<u8>, SocketAddr)> = HashMap::new();
    while hub.generation.load(Ordering::SeqCst) == generation {
        // Calls the hosts asked for.
        while let Ok(d) = dial_rx.try_recv() {
            match place_call(&hub, &sock, local_port, d) {
                Ok((id, o)) => {
                    outgoing.insert(id, o);
                }
                Err((d, why)) => hub.dial_state(d.by, &d.number, "failed", why, &d.key),
            }
        }
        // The INVITE again until the other side answers at all; no answer: give up.
        let now = Instant::now();
        let mut over = Vec::new();
        for (id, o) in outgoing.iter_mut() {
            if !o.provisional && now.duration_since(o.sent_at) >= Duration::from_millis(500 * (1u64 << o.resend.min(3))) {
                if o.resend >= 6 {
                    over.push((id.clone(), "failed", "timeout"));
                    continue;
                }
                let _ = sock.send_to(&o.invite, o.to);
                o.resend += 1;
                o.sent_at = now;
            }
            if now.duration_since(o.started) > Duration::from_secs(45) {
                let _ = sock.send_to(&cancel_for(o), o.to);
                over.push((id.clone(), "noAnswer", ""));
            }
        }
        for (id, state, why) in over {
            if let Some(o) = outgoing.remove(&id) {
                hub.dial_state(o.dial.by, &o.dial.number, state, why, &o.dial.key);
            }
        }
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
        acks.retain(|id, _| calls.contains_key(id));
        let (n, from) = match crate::wait::recv_from(&sock, &mut buf) {
            Ok(x) => x,
            Err(_) => continue,
        };
        let Some(req) = Msg::parse(&buf[..n]) else { continue };
        let method = req.method().to_string();
        let call_id = req.get("call-id").unwrap_or("").to_string();
        if method.is_empty() {
            // A response: to a call we placed (or to our BYE or CANCEL, which needs nothing).
            if req.cseq().1 != "INVITE" {
                continue;
            }
            let status = status_of(&req);
            if let Some((ack, to)) = acks.get(&call_id) {
                let _ = sock.send_to(ack, *to); // the 200 OK again: our ACK was lost
                continue;
            }
            let Some(o) = outgoing.get_mut(&call_id) else { continue };
            if status < 200 {
                o.provisional = true;
                if (status == 180 || status == 183) && !o.ringing {
                    o.ringing = true;
                    hub.dial_state(o.dial.by, &o.dial.number, "ringing", "", &o.dial.key);
                }
                continue;
            }
            let mut o = outgoing.remove(&call_id).unwrap();
            if status >= 300 {
                let _ = sock.send_to(&ack_for(&o, &req, &o.uri, false), from);
                let state = match status {
                    486 | 600 => "busy",
                    603 => "declined",
                    408 | 480 | 487 => "noAnswer",
                    _ => "failed",
                };
                hub.dial_state(o.dial.by, &o.dial.number, state, &status.to_string(), &o.dial.key);
                continue;
            }
            // Answered: ACK, then the line joins the meeting like a caller who knew the code.
            let target = req.get("contact").map(|c| c.trim_start_matches('<').split('>').next().unwrap_or("").to_string()).filter(|c| !c.is_empty()).unwrap_or_else(|| o.uri.clone());
            let ack = ack_for(&o, &req, &target, true);
            let _ = sock.send_to(&ack, from);
            acks.insert(call_id.clone(), (ack, from));
            let sdp = parse_sdp(&req.body);
            let pt = sdp.payloads.iter().copied().find(|p| *p == 0 || *p == 8);
            let (Some(remote), Some(pt), Some(rtp)) = (sdp.addr, pt, o.rtp.take()) else {
                hub.dial_state(o.dial.by, &o.dial.number, "failed", "sdp", &o.dial.key);
                continue;
            };
            let dialog = Dialog {
                sock: sock.try_clone().ok(),
                peer: from,
                call_id: call_id.clone(),
                from: o.from_hdr.clone(),
                to: req.get("to").unwrap_or("").to_string(),
                target,
                via_host: o.via.clone(),
                contact: o.contact.clone(),
            };
            hub.dial_state(o.dial.by, &o.dial.number, "answered", "", &o.dial.key);
            let (etx, erx) = channel();
            let acked = Arc::new(AtomicBool::new(true));
            let ended = Arc::new(AtomicBool::new(false));
            let (h, a, e) = (hub.clone(), acked.clone(), ended.clone());
            let Dial { code, name, key, .. } = o.dial;
            let dtmf = sdp.dtmf.unwrap_or(101);
            let video = crate::sipvideo::parse_video(&req.body).and_then(|v| VideoLine::new(o.video.take()?, &v, remote.ip()));
            std::thread::spawn(move || {
                let line = Line { hub: h, rtp, remote, pt, pt_in: None, dtmf, events: erx, dialog: Hangup::Sip(dialog), acked: a, dial_key: key, video, keys: None };
                line.run(Some(code), None, name, from.ip().to_string());
                e.store(true, Ordering::Relaxed);
            });
            calls.insert(call_id, Call { events: etx, ended, response: Vec::new(), to: from, acked, sent_at: Instant::now(), resend: 0 });
            continue;
        }
        let local = local_ip_for(from);
        // Behind NAT the settings name the public address phones must send to.
        let public: IpAddr = hub.cfg().sip_address.parse().ok().filter(|a: &IpAddr| a.is_ipv4() == local.is_ipv4()).unwrap_or(local);
        let contact = format!("sip:meet@{}", SocketAddr::new(public, local_port));
        match method.as_str() {
            "INVITE" => {
                if let Some(c) = calls.get(&call_id) {
                    // A retransmission, or a re-INVITE (hold, a new address): the same answer.
                    if !c.response.is_empty() {
                        let _ = sock.send_to(&c.response, from);
                    }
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
                let mut body = format!(
                    "v=0\r\no=MyNetMeetingServer {session} 1 IN {ip_kind} {public}\r\ns=MyNetMeetingServer\r\nc=IN {ip_kind} {public}\r\nt=0 0\r\nm=audio {rtp_port} RTP/AVP {pt} {dtmf}\r\na=rtpmap:{pt} {codec}/8000\r\na=rtpmap:{dtmf} telephone-event/8000\r\na=fmtp:{dtmf} 0-15\r\na=ptime:20\r\na=sendrecv\r\n"
                );
                // A room system's video: H.264 is taken; any other video is refused (port 0).
                let mut video = None;
                if let Some(v) = crate::sipvideo::parse_video(&req.body) {
                    let sock = v.pt.filter(|_| v.port > 0).and_then(|_| rtp_socket(local, cfg.rtp_port_min, cfg.rtp_port_max).ok());
                    match (v.pt, sock) {
                        (Some(vpt), Some(sock)) => {
                            body.push_str(&crate::sipvideo::video_section(sock.local_addr().map(|a| a.port()).unwrap_or(0), vpt));
                            video = VideoLine::new(sock, &v, remote.ip());
                        }
                        _ => body.push_str(&format!("m=video 0 RTP/AVP {}\r\n", v.first)),
                    }
                }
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
                    let line = Line { hub: h, rtp, remote, pt, pt_in: None, dtmf, events: erx, dialog: Hangup::Sip(dialog), acked: a, dial_key: String::new(), video, keys: None };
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
                acks.remove(&call_id);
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

pub(crate) struct Dialog {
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

pub(crate) struct Line {
    pub(crate) hub: Arc<Hub>,
    pub(crate) rtp: UdpSocket,
    pub(crate) remote: SocketAddr,
    pub(crate) pt: u8,
    /// The payload type of the caller's sound when it is not `pt` (H.323 channels open each way).
    pub(crate) pt_in: Option<u8>,
    pub(crate) dtmf: u8,
    pub(crate) events: Receiver<CallEvent>,
    pub(crate) dialog: Hangup,
    pub(crate) acked: Arc<AtomicBool>,
    /// A call a host placed: joins without passcode or waiting room.
    pub(crate) dial_key: String,
    /// The room system's video, when it offered H.264.
    pub(crate) video: Option<VideoLine>,
    /// Keypad keys that come by signalling rather than in the RTP (H.323's H.245).
    pub(crate) keys: Option<Receiver<char>>,
}

/// A call's video: its socket, where the room system receives RTP and RTCP, the payload type.
pub(crate) struct VideoLine {
    sock: UdpSocket,
    remote: SocketAddr,
    pub(crate) rtcp: SocketAddr,
    /// The payload type it sends (and the one this side sends, unless `pt_out` says otherwise).
    pt: u8,
    pub(crate) pt_out: Option<u8>,
    depacketizer: crate::sipvideo::Depacketizer,
    /// The room system's SSRC (for key frame requests), what goes out, when a key frame was asked.
    their_ssrc: u32,
    ssrc: u32,
    seq: u16,
    started: Instant,
    asked_at: Option<Instant>,
}

impl VideoLine {
    pub(crate) fn new(sock: UdpSocket, offer: &crate::sipvideo::VideoOffer, ip: IpAddr) -> Option<VideoLine> {
        let pt = offer.pt?;
        if offer.port == 0 || sock.set_nonblocking(true).is_err() {
            return None;
        }
        let ip = offer.ip.unwrap_or(ip);
        let remote = SocketAddr::new(ip, offer.port);
        let rtcp = if offer.rtcp_mux { remote } else { SocketAddr::new(ip, offer.port.wrapping_add(1)) };
        Some(VideoLine { sock, remote, rtcp, pt, pt_out: None, depacketizer: Default::default(), their_ssrc: 0, ssrc: rand::random(), seq: rand::random(), started: Instant::now(), asked_at: None })
    }

    /// A key frame from the room system (at most every half second).
    fn ask_keyframe(&mut self) {
        if self.asked_at.is_some_and(|t| t.elapsed() < Duration::from_millis(500)) {
            return;
        }
        self.asked_at = Some(Instant::now());
        let _ = self.sock.send_to(&crate::sipvideo::pli(self.ssrc, self.their_ssrc), self.rtcp);
    }

    /// One frame (Annex B) to the room system.
    fn send_frame(&mut self, annexb: &[u8]) {
        let ts = (self.started.elapsed().as_micros() * 9 / 100) as u32;
        let packets = crate::sipvideo::packetize(annexb, 1200);
        let last = packets.len().saturating_sub(1);
        for (i, p) in packets.iter().enumerate() {
            let mut out = Vec::with_capacity(12 + p.len());
            out.push(0x80);
            out.push(self.pt_out.unwrap_or(self.pt) | if i == last { 0x80 } else { 0 });
            out.extend_from_slice(&self.seq.to_be_bytes());
            out.extend_from_slice(&ts.to_be_bytes());
            out.extend_from_slice(&self.ssrc.to_be_bytes());
            out.extend_from_slice(p);
            let _ = self.sock.send_to(&out, self.remote);
            self.seq = self.seq.wrapping_add(1);
        }
    }
}

impl Line {
    pub(crate) fn run(mut self, code: Option<String>, pass: Option<String>, name: String, address: String) {
        let _ = self.rtp.set_read_timeout(Some(Duration::from_millis(5)));
        let (tx, rx) = channel::<String>();
        let has_video = self.video.is_some();
        let id = self.hub.connect(address, tx);
        self.hub.message(id, &json!({ "t": "hello", "name": name, "device": "phone" }).to_string());
        let mut phase = Phase::AskCode;
        let mut code = code;
        let mut pass = pass;
        let mut digits = String::new();
        let mut tries = 0;
        let mut out: std::collections::VecDeque<i16> = std::collections::VecDeque::new();
        let mut meeting: std::collections::VecDeque<i16> = std::collections::VecDeque::new();
        let (hub, dial_key) = (self.hub.clone(), self.dial_key.clone());
        let join = |code: &str, pass: &str| {
            hub.message(id, &json!({ "t": "join", "code": code, "passcode": pass, "name": name, "audio": true, "video": has_video, "dialKey": dial_key }).to_string());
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
        let mut dtmf = DtmfReader::default();
        let mut keys_in: Vec<char> = Vec::new();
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
            while let Ok((n, from)) = crate::wait::recv_from(&self.rtp, &mut buf) {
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
                    if let Some(key) = dtmf.feed(rtp_ts, payload) {
                        keys_in.push(key);
                    }
                    continue;
                }
                let pt_in = self.pt_in.unwrap_or(self.pt);
                if pt != pt_in || phase != Phase::In {
                    continue;
                }
                let samples: Vec<i16> = payload.iter().map(|b| if pt_in == 0 { ulaw_decode(*b) } else { alaw_decode(*b) }).collect();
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
            // The room system's camera: whole frames to the meeting; its key frame requests to the bridge.
            if let Some(v) = self.video.as_mut() {
                let mut vbuf = [0u8; 2048];
                while let Ok((n, from)) = v.sock.recv_from(&mut vbuf) {
                    if from.ip() != v.remote.ip() || n < 8 {
                        continue;
                    }
                    let packet = &vbuf[..n];
                    // RTCP (on the same port when muxed): payload types 200…206.
                    if (200..=206).contains(&packet[1]) {
                        if crate::sipvideo::asks_keyframe(packet) {
                            self.hub.message(id, &json!({ "t": "phoneWantsKey" }).to_string());
                        }
                        continue;
                    }
                    if n < 12 || packet[1] & 0x7F != v.pt {
                        continue;
                    }
                    last_rtp = Instant::now();
                    v.their_ssrc = u32::from_be_bytes([packet[8], packet[9], packet[10], packet[11]]);
                    let cc = (packet[0] & 0x0F) as usize;
                    let mut start = 12 + cc * 4;
                    if packet[0] & 0x10 != 0 && n >= start + 4 {
                        start += 4 + 4 * u16::from_be_bytes([packet[start + 2], packet[start + 3]]) as usize;
                    }
                    if start >= n {
                        continue;
                    }
                    let seq = u16::from_be_bytes([packet[2], packet[3]]);
                    if let Some((frame, key)) = v.depacketizer.push(seq, packet[1] & 0x80 != 0, &packet[start..]) {
                        if phase == Phase::In {
                            self.hub.phone_video(id, &b64.encode(&frame), key);
                        }
                    }
                }
            }
            // A key whose end packets were all lost counts once the line is quiet.
            if let Some(key) = dtmf.stale(Instant::now()) {
                keys_in.push(key);
            }
            if let Some(keys) = &self.keys {
                keys_in.extend(keys.try_iter());
            }
            for key in keys_in.drain(..) {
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
                        let p: String = digits.trim_matches('#').to_string();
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
                    // Keys while the meeting is asked (the # after a full code, a key pressed early): not part of the passcode.
                    Phase::Joining => digits.clear(),
                    _ => {}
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
                            if let Some(v) = self.video.as_mut() {
                                v.ask_keyframe();
                            }
                        }
                        phase = Phase::In;
                        audio = v.pointer("/self/audio").and_then(|x| x.as_bool()).unwrap_or(false);
                    }
                    "waiting" => phase = Phase::Waiting,
                    "phoneVideoOut" => {
                        if let (Some(v), Ok(bytes)) = (self.video.as_mut(), b64.decode(s("d"))) {
                            v.send_frame(&bytes);
                        }
                    }
                    "phoneKeyframe" => {
                        if let Some(v) = self.video.as_mut() {
                            v.ask_keyframe();
                        }
                    }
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

/// RFC 4733 keys from the caller's RTP: one key per event (its timestamp). An event counts at its
/// end bit; when every end packet is lost, it counts when the next event starts or after 250 ms
/// without key packets, so a busy line never drops a digit of the meeting ID.
#[derive(Default)]
struct DtmfReader {
    /// The event heard last: its timestamp, key, whether it was counted, when its last packet came.
    current: Option<(u32, char, bool, Instant)>,
}

impl DtmfReader {
    fn key_of(event: u8) -> Option<char> {
        match event {
            d @ 0..=9 => Some((b'0' + d) as char),
            10 => Some('*'),
            11 => Some('#'),
            _ => None,
        }
    }

    /// A telephone-event packet; returns a key once per event.
    fn feed(&mut self, rtp_ts: u32, payload: &[u8]) -> Option<char> {
        self.feed_at(rtp_ts, payload, Instant::now())
    }

    fn feed_at(&mut self, rtp_ts: u32, payload: &[u8], now: Instant) -> Option<char> {
        if payload.len() < 4 {
            return None;
        }
        let key = Self::key_of(payload[0])?;
        let end = payload[1] & 0x80 != 0;
        let mut out = None;
        match self.current {
            Some((ts, k, counted, _)) if ts == rtp_ts => {
                self.current = Some((ts, k, counted || end, now));
                if end && !counted {
                    out = Some(k);
                }
            }
            prev => {
                // A new event: the one before, never ended, counts first.
                if let Some((_, k, false, _)) = prev {
                    out = Some(k);
                }
                self.current = Some((rtp_ts, key, end, now));
                if end {
                    // Both a lost end of the one before and this one's end at once: the later waits for stale().
                    if out.is_none() {
                        out = Some(key);
                    } else {
                        self.current = Some((rtp_ts, key, false, now));
                    }
                }
            }
        }
        out
    }

    /// An event not yet counted whose packets stopped coming.
    fn stale(&mut self, now: Instant) -> Option<char> {
        match self.current {
            Some((ts, k, false, at)) if now.duration_since(at) >= Duration::from_millis(250) => {
                self.current = Some((ts, k, true, at));
                Some(k)
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::DtmfReader;
    use std::time::{Duration, Instant};

    #[test]
    fn keys_count_once_even_when_end_packets_are_lost() {
        let t0 = Instant::now();
        let mut r = DtmfReader::default();
        let start = |k: u8| [k, 10, 0, 160];
        let end = |k: u8| [k, 0x80 | 10, 2, 128];
        // An event with its end repeated: once.
        assert_eq!(r.feed_at(100, &start(1), t0), None);
        assert_eq!(r.feed_at(100, &end(1), t0), Some('1'));
        assert_eq!(r.feed_at(100, &end(1), t0), None);
        // Every end lost: the next event brings it in.
        assert_eq!(r.feed_at(200, &start(2), t0), None);
        assert_eq!(r.feed_at(300, &start(11), t0), Some('2'));
        assert_eq!(r.feed_at(300, &end(11), t0), Some('#'));
        // The same key twice in a row is two events (two timestamps).
        assert_eq!(r.feed_at(400, &end(5), t0), Some('5'));
        assert_eq!(r.feed_at(500, &end(5), t0), Some('5'));
        // The last key without an end: counted once the line is quiet.
        assert_eq!(r.feed_at(600, &start(7), t0), None);
        assert_eq!(r.stale(t0 + Duration::from_millis(100)), None);
        assert_eq!(r.stale(t0 + Duration::from_millis(300)), Some('7'));
        assert_eq!(r.stale(t0 + Duration::from_millis(900)), None);
        // Not a key (a flash event), or too short: nothing.
        assert_eq!(r.feed_at(700, &[16, 0x80, 0, 0], t0), None);
        assert_eq!(r.feed_at(800, &[1, 0x80], t0), None);
    }

    use super::*;

    #[test]
    fn where_a_call_goes() {
        assert!(valid_host_port("pbx.example.org"));
        assert!(valid_host_port("10.0.0.5:5080"));
        assert!(valid_host_port("[::1]:5060"));
        assert!(!valid_host_port("pbx example"));
        assert!(!valid_host_port("host:0"));
        assert!(!valid_host_port("[nope]"));
        assert_eq!(dial_target("+82 10-1234-5678", "trunk.example:5060"), Some(("sip:+821012345678@trunk.example:5060".into(), "trunk.example:5060".into())));
        assert_eq!(dial_target("1234", ""), None, "a number needs the trunk");
        assert_eq!(dial_target("sip:alice@127.0.0.1:5099", ""), Some(("sip:alice@127.0.0.1:5099".into(), "127.0.0.1:5099".into())));
        assert_eq!(dial_target("bob@pbx.local", ""), Some(("sip:bob@pbx.local".into(), "pbx.local".into())));
        assert_eq!(dial_target("12", "t"), None);
        assert_eq!(dial_target("12+34", "t"), None);
        assert_eq!(dial_target("a b@host", ""), None);
    }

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
