//! A TURN relay (RFC 8656) on the meeting port: UDP beside STUN, and TCP on the same port as HTTPS
//! (a connection whose first byte is 0x00 is a STUN/TURN one). Two windows that cannot reach each
//! other directly (strict NAT, a firewall that lets only the meeting port through) send their media
//! through the server instead. The relay itself speaks UDP to the peers (REQUESTED-TRANSPORT 17).
//!
//! Credentials are made for each connection (`credentials`): the user name is
//! "<expiry seconds>:<connection id>" and the password base64(HMAC-SHA1(secret, user name)), the
//! secret lives only as long as the server runs. Requests are checked with the long-term
//! mechanism (realm, nonce, MESSAGE-INTEGRITY with MD5(user:realm:password)).

use crate::hub::Hub;
use base64::Engine;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const COOKIE: u32 = 0x2112_A442;
pub const REALM: &str = "mymeet";

const BINDING: u16 = 0x001;
const ALLOCATE: u16 = 0x003;
const REFRESH: u16 = 0x004;
const SEND: u16 = 0x006;
const DATA: u16 = 0x007;
const CREATE_PERMISSION: u16 = 0x008;
const CHANNEL_BIND: u16 = 0x009;

const A_USERNAME: u16 = 0x0006;
const A_INTEGRITY: u16 = 0x0008;
const A_ERROR: u16 = 0x0009;
const A_CHANNEL: u16 = 0x000C;
const A_LIFETIME: u16 = 0x000D;
const A_PEER: u16 = 0x0012;
const A_DATA: u16 = 0x0013;
const A_REALM: u16 = 0x0014;
const A_NONCE: u16 = 0x0015;
const A_RELAYED: u16 = 0x0016;
const A_FAMILY: u16 = 0x0017;
const A_TRANSPORT: u16 = 0x0019;
const A_MAPPED: u16 = 0x0020;
const A_SOFTWARE: u16 = 0x8022;
const A_FINGERPRINT: u16 = 0x8028;

const DEFAULT_LIFETIME: u64 = 600;
const MAX_LIFETIME: u64 = 3600;
const PERMISSION_SECS: u64 = 300;
const CHANNEL_SECS: u64 = 600;
/// Allocations one user name (one connection) may hold, and the whole server.
const PER_USER: usize = 12;
pub const MAX_ALLOCATIONS: usize = 1000;

// ───────── hashes the protocol needs (MD5 for the long-term key, CRC-32 for FINGERPRINT)

pub fn md5(data: &[u8]) -> [u8; 16] {
    const S: [u32; 64] = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
    let k: Vec<u32> = (0..64).map(|i| ((i as f64 + 1.0).sin().abs() * 4_294_967_296.0) as u32).collect();
    let mut msg = data.to_vec();
    let bits = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bits.to_le_bytes());
    let (mut a0, mut b0, mut c0, mut d0) = (0x6745_2301u32, 0xefcd_ab89u32, 0x98ba_dcfeu32, 0x1032_5476u32);
    for chunk in msg.chunks(64) {
        let m: Vec<u32> = chunk.chunks(4).map(|w| u32::from_le_bytes([w[0], w[1], w[2], w[3]])).collect();
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i / 16 {
                0 => ((b & c) | (!b & d), i),
                1 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                2 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let f = f.wrapping_add(a).wrapping_add(k[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(S[i]));
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }
    let mut out = [0u8; 16];
    for (i, w) in [a0, b0, c0, d0].iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&w.to_le_bytes());
    }
    out
}

pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn hmac_sha1(key: &[u8], data: &[u8]) -> [u8; 20] {
    let k = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key);
    let tag = ring::hmac::sign(&k, data);
    let mut out = [0u8; 20];
    out.copy_from_slice(tag.as_ref());
    out
}

// ───────── STUN messages

/// One parsed STUN message: its type, transaction id and attributes (with where each began).
pub struct Message {
    pub kind: u16,
    pub tid: [u8; 12],
    pub attrs: Vec<(u16, usize, Vec<u8>)>,
    pub raw: Vec<u8>,
}

impl Message {
    pub fn parse(data: &[u8]) -> Option<Message> {
        if data.len() < 20 || data[0] & 0xC0 != 0 {
            return None;
        }
        let kind = u16::from_be_bytes([data[0], data[1]]);
        let len = u16::from_be_bytes([data[2], data[3]]) as usize;
        if u32::from_be_bytes([data[4], data[5], data[6], data[7]]) != COOKIE || data.len() < 20 + len || !len.is_multiple_of(4) {
            return None;
        }
        let mut tid = [0u8; 12];
        tid.copy_from_slice(&data[8..20]);
        let mut attrs = Vec::new();
        let mut i = 20;
        while i + 4 <= 20 + len {
            let t = u16::from_be_bytes([data[i], data[i + 1]]);
            let l = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
            if i + 4 + l > 20 + len {
                return None;
            }
            attrs.push((t, i, data[i + 4..i + 4 + l].to_vec()));
            i += 4 + l.div_ceil(4) * 4;
        }
        Some(Message { kind, tid, attrs, raw: data[..20 + len].to_vec() })
    }

    pub fn method(&self) -> u16 {
        (self.kind & 0x000F) | ((self.kind & 0x00E0) >> 1) | ((self.kind & 0x3E00) >> 2)
    }

    /// 0 request, 1 indication, 2 success, 3 error.
    pub fn class(&self) -> u16 {
        ((self.kind >> 4) & 1) | ((self.kind >> 7) & 2)
    }

    pub fn get(&self, t: u16) -> Option<&[u8]> {
        self.attrs.iter().find(|a| a.0 == t).map(|a| a.2.as_slice())
    }

    pub fn text(&self, t: u16) -> String {
        self.get(t).map(|v| String::from_utf8_lossy(v).into_owned()).unwrap_or_default()
    }

    pub fn peers(&self) -> Vec<SocketAddr> {
        self.attrs.iter().filter(|a| a.0 == A_PEER).filter_map(|a| xor_address(&a.2, &self.tid)).collect()
    }

    /// Whether MESSAGE-INTEGRITY is there and right for `key`.
    pub fn integrity_ok(&self, key: &[u8]) -> bool {
        let Some((_, pos, value)) = self.attrs.iter().find(|a| a.0 == A_INTEGRITY) else { return false };
        if value.len() != 20 {
            return false;
        }
        let mut head = self.raw[..*pos].to_vec();
        let len = (*pos - 20 + 24) as u16;
        head[2..4].copy_from_slice(&len.to_be_bytes());
        crate::config::same_bytes(&hmac_sha1(key, &head), value)
    }
}

pub fn kind_of(method: u16, class: u16) -> u16 {
    (method & 0x000F) | ((method & 0x0070) << 1) | ((method & 0x0F80) << 2) | ((class & 1) << 4) | ((class & 2) << 7)
}

/// Builds a STUN message; `key` adds MESSAGE-INTEGRITY, and FINGERPRINT always ends it.
pub struct Builder {
    out: Vec<u8>,
}

impl Builder {
    pub fn new(kind: u16, tid: &[u8; 12]) -> Builder {
        let mut out = Vec::with_capacity(128);
        out.extend_from_slice(&kind.to_be_bytes());
        out.extend_from_slice(&[0, 0]);
        out.extend_from_slice(&COOKIE.to_be_bytes());
        out.extend_from_slice(tid);
        Builder { out }
    }

    pub fn attr(mut self, t: u16, value: &[u8]) -> Builder {
        self.out.extend_from_slice(&t.to_be_bytes());
        self.out.extend_from_slice(&(value.len() as u16).to_be_bytes());
        self.out.extend_from_slice(value);
        while !self.out.len().is_multiple_of(4) {
            self.out.push(0);
        }
        self
    }

    pub fn address(self, t: u16, a: SocketAddr) -> Builder {
        let tid: [u8; 12] = self.out[8..20].try_into().unwrap_or([0; 12]);
        let v = xor_value(a, &tid);
        self.attr(t, &v)
    }

    fn set_len(&mut self, extra: usize) {
        let len = (self.out.len() - 20 + extra) as u16;
        self.out[2..4].copy_from_slice(&len.to_be_bytes());
    }

    pub fn finish(mut self, key: Option<&[u8]>) -> Vec<u8> {
        if let Some(key) = key {
            self.set_len(24);
            let mac = hmac_sha1(key, &self.out);
            self = self.attr(A_INTEGRITY, &mac);
        }
        self.set_len(8);
        let crc = crc32(&self.out) ^ 0x5354_554E;
        self.attr(A_FINGERPRINT, &crc.to_be_bytes()).out
    }
}

fn xor_value(a: SocketAddr, tid: &[u8; 12]) -> Vec<u8> {
    let mut v = Vec::with_capacity(20);
    let port = a.port() ^ (COOKIE >> 16) as u16;
    match a.ip() {
        IpAddr::V4(ip) => {
            v.extend_from_slice(&[0, 1]);
            v.extend_from_slice(&port.to_be_bytes());
            v.extend_from_slice(&(u32::from(ip) ^ COOKIE).to_be_bytes());
        }
        IpAddr::V6(ip) => {
            v.extend_from_slice(&[0, 2]);
            v.extend_from_slice(&port.to_be_bytes());
            let mut key = COOKIE.to_be_bytes().to_vec();
            key.extend_from_slice(tid);
            v.extend(ip.octets().iter().zip(key).map(|(a, k)| a ^ k));
        }
    }
    v
}

pub fn xor_address(v: &[u8], tid: &[u8; 12]) -> Option<SocketAddr> {
    if v.len() < 8 {
        return None;
    }
    let port = u16::from_be_bytes([v[2], v[3]]) ^ (COOKIE >> 16) as u16;
    match v[1] {
        1 => Some(SocketAddr::new(IpAddr::V4(Ipv4Addr::from(u32::from_be_bytes([v[4], v[5], v[6], v[7]]) ^ COOKIE)), port)),
        2 if v.len() >= 20 => {
            let mut key = COOKIE.to_be_bytes().to_vec();
            key.extend_from_slice(tid);
            let mut o = [0u8; 16];
            for i in 0..16 {
                o[i] = v[4 + i] ^ key[i];
            }
            Some(SocketAddr::new(IpAddr::V6(Ipv6Addr::from(o)), port))
        }
        _ => None,
    }
}

fn error_value(code: u16, reason: &str) -> Vec<u8> {
    let mut v = vec![0, 0, (code / 100) as u8, (code % 100) as u8];
    v.extend_from_slice(reason.as_bytes());
    v
}

/// A ChannelData message (over TCP padded to four bytes).
pub fn channel_data(channel: u16, data: &[u8], tcp: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + data.len() + 3);
    out.extend_from_slice(&channel.to_be_bytes());
    out.extend_from_slice(&(data.len() as u16).to_be_bytes());
    out.extend_from_slice(data);
    if tcp {
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }
    out
}

// ───────── the relay

/// Where a client's allocation sends back what the peers send: its UDP address, or its TCP connection.
#[derive(Clone)]
pub enum Back {
    Udp(Arc<UdpSocket>, SocketAddr),
    Tcp(Sender<Vec<u8>>),
}

impl Back {
    fn send(&self, data: Vec<u8>) {
        match self {
            Back::Udp(sock, to) => {
                let _ = sock.send_to(&data, to);
            }
            Back::Tcp(tx) => {
                let _ = tx.send(data);
            }
        }
    }

    fn tcp(&self) -> bool {
        matches!(self, Back::Tcp(_))
    }
}

struct Alloc {
    user: String,
    relay: Arc<UdpSocket>,
    relayed: SocketAddr,
    back: Back,
    expires: Mutex<Instant>,
    perms: Mutex<HashMap<IpAddr, Instant>>,
    channels: Mutex<HashMap<u16, (SocketAddr, Instant)>>,
    alive: AtomicBool,
    /// Bytes relayed both ways (the admin console's status).
    bytes: std::sync::atomic::AtomicU64,
    /// The client is on this computer (tests and the server's own windows): loopback peers are allowed.
    local: bool,
}

impl Alloc {
    fn permitted(&self, ip: IpAddr) -> bool {
        self.perms.lock().unwrap().get(&ip).is_some_and(|t| *t > Instant::now())
    }
}

/// The relay's state: allocations by the client's transport address.
pub struct Turn {
    secret: [u8; 32],
    allocs: Mutex<HashMap<(bool, SocketAddr), Arc<Alloc>>>,
}

impl Default for Turn {
    fn default() -> Self {
        Self::new()
    }
}

/// What the relay needs from the server's settings for one request.
pub struct Ctx {
    /// The address peers reach the relay at (empty: the client's own view of the server).
    pub public: Option<IpAddr>,
    /// The server's address the request came in on (TCP), when known.
    pub local: Option<IpAddr>,
    pub port_min: u16,
    pub port_max: u16,
}

impl Turn {
    pub fn new() -> Turn {
        Turn { secret: rand::random(), allocs: Mutex::new(HashMap::new()) }
    }

    /// The user name and password for a connection, good for `ttl` seconds.
    pub fn credentials(&self, tag: u64, ttl: u64) -> (String, String) {
        let expiry = crate::config::now_ms() / 1000 + ttl;
        let user = format!("{expiry}:{tag}");
        (user.clone(), self.password(&user))
    }

    fn password(&self, user: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(hmac_sha1(&self.secret, user.as_bytes()))
    }

    fn nonce(&self) -> String {
        let now = crate::config::now_ms() / 1000;
        let mac = hmac_sha1(&self.secret, format!("nonce{now}").as_bytes());
        format!("{now:x}-{}", mac[..6].iter().map(|b| format!("{b:02x}")).collect::<String>())
    }

    fn nonce_ok(&self, nonce: &str) -> bool {
        let Some((t, mac)) = nonce.split_once('-') else { return false };
        let Ok(at) = u64::from_str_radix(t, 16) else { return false };
        let want: String = hmac_sha1(&self.secret, format!("nonce{at}").as_bytes())[..6].iter().map(|b| format!("{b:02x}")).collect();
        crate::config::same(&want, mac) && crate::config::now_ms() / 1000 < at + 3600
    }

    /// The long-term key of a user name the server made, while it is valid.
    fn key_of(&self, user: &str) -> Option<Vec<u8>> {
        let expiry: u64 = user.split(':').next()?.parse().ok()?;
        if expiry < crate::config::now_ms() / 1000 {
            return None;
        }
        Some(md5(format!("{user}:{REALM}:{}", self.password(user)).as_bytes()).to_vec())
    }

    pub fn allocations(&self) -> usize {
        self.allocs.lock().unwrap().len()
    }

    pub fn relayed_bytes(&self) -> u64 {
        self.allocs.lock().unwrap().values().map(|a| a.bytes.load(Ordering::Relaxed)).sum()
    }

    /// Drops allocations, permissions and channels whose time is over (once a second).
    pub fn expire(&self) {
        let now = Instant::now();
        self.allocs.lock().unwrap().retain(|_, a| {
            let keep = *a.expires.lock().unwrap() > now && a.alive.load(Ordering::Relaxed);
            if keep {
                a.perms.lock().unwrap().retain(|_, t| *t > now);
                a.channels.lock().unwrap().retain(|_, (_, t)| *t > now);
            } else {
                a.alive.store(false, Ordering::Relaxed);
            }
            keep
        });
    }

    /// Closes every allocation of a TCP connection that went away.
    pub fn drop_client(&self, tcp: bool, client: SocketAddr) {
        if let Some(a) = self.allocs.lock().unwrap().remove(&(tcp, client)) {
            a.alive.store(false, Ordering::Relaxed);
        }
    }

    pub fn clear(&self) {
        for a in self.allocs.lock().unwrap().drain() {
            a.1.alive.store(false, Ordering::Relaxed);
        }
    }

    /// A ChannelData message from the client: on to the peer bound to its channel.
    fn channel_in(&self, tcp: bool, client: SocketAddr, data: &[u8]) {
        if data.len() < 4 {
            return;
        }
        let ch = u16::from_be_bytes([data[0], data[1]]);
        let len = u16::from_be_bytes([data[2], data[3]]) as usize;
        if data.len() < 4 + len {
            return;
        }
        let Some(a) = self.allocs.lock().unwrap().get(&(tcp, client)).cloned() else { return };
        let peer = a.channels.lock().unwrap().get(&ch).filter(|(_, t)| *t > Instant::now()).map(|(p, _)| *p);
        if let Some(peer) = peer {
            if a.permitted(peer.ip()) {
                a.bytes.fetch_add(len as u64, Ordering::Relaxed);
                let _ = a.relay.send_to(&data[4..4 + len], peer);
            }
        }
    }

    /// One message from a client (STUN or ChannelData); the answer to send back, if any.
    pub fn handle(&self, data: &[u8], client: SocketAddr, back: &Back, ctx: &Ctx) -> Option<Vec<u8>> {
        let tcp = back.tcp();
        if data.first().is_some_and(|b| (0x40..=0x7F).contains(b)) {
            self.channel_in(tcp, client, data);
            return None;
        }
        let msg = Message::parse(data)?;
        let (method, class) = (msg.method(), msg.class());
        if method == BINDING && class == 0 {
            return Some(Builder::new(kind_of(BINDING, 2), &msg.tid).address(A_MAPPED, client).finish(None));
        }
        if class == 1 {
            if method == SEND {
                self.send_indication(tcp, client, &msg);
            }
            return None;
        }
        if class != 0 || !matches!(method, ALLOCATE | REFRESH | CREATE_PERMISSION | CHANNEL_BIND) {
            return None;
        }
        // The long-term credential mechanism: first a 401 with the realm and a nonce.
        let user = msg.text(A_USERNAME);
        let challenge = |code: u16, reason: &str| Builder::new(kind_of(method, 3), &msg.tid).attr(A_ERROR, &error_value(code, reason)).attr(A_REALM, REALM.as_bytes()).attr(A_NONCE, self.nonce().as_bytes()).attr(A_SOFTWARE, b"MyNetMeetingServer").finish(None);
        if msg.get(A_INTEGRITY).is_none() || user.is_empty() {
            return Some(challenge(401, "Unauthorized"));
        }
        let Some(key) = self.key_of(&user) else { return Some(challenge(401, "Unauthorized")) };
        if !msg.integrity_ok(&key) {
            return Some(challenge(401, "Unauthorized"));
        }
        if !self.nonce_ok(&msg.text(A_NONCE)) {
            return Some(challenge(438, "Stale Nonce"));
        }
        let fail = |code: u16, reason: &str| Builder::new(kind_of(method, 3), &msg.tid).attr(A_ERROR, &error_value(code, reason)).finish(Some(&key));
        if method == ALLOCATE {
            return Some(self.allocate(&msg, client, back, ctx, &user, &key).unwrap_or_else(|(c, r)| fail(c, r)));
        }
        let Some(a) = self.allocs.lock().unwrap().get(&(tcp, client)).cloned() else { return Some(fail(437, "Allocation Mismatch")) };
        if a.user != user {
            return Some(fail(441, "Wrong Credentials"));
        }
        let ok = || Builder::new(kind_of(method, 2), &msg.tid);
        match method {
            REFRESH => {
                let want = msg.get(A_LIFETIME).filter(|v| v.len() == 4).map(|v| u64::from(u32::from_be_bytes([v[0], v[1], v[2], v[3]]))).unwrap_or(DEFAULT_LIFETIME);
                if want == 0 {
                    a.alive.store(false, Ordering::Relaxed);
                    self.allocs.lock().unwrap().remove(&(tcp, client));
                    return Some(ok().attr(A_LIFETIME, &0u32.to_be_bytes()).finish(Some(&key)));
                }
                let secs = want.clamp(DEFAULT_LIFETIME, MAX_LIFETIME);
                *a.expires.lock().unwrap() = Instant::now() + Duration::from_secs(secs);
                Some(ok().attr(A_LIFETIME, &(secs as u32).to_be_bytes()).finish(Some(&key)))
            }
            CREATE_PERMISSION => {
                let peers = msg.peers();
                if peers.is_empty() {
                    return Some(fail(400, "Bad Request"));
                }
                if peers.iter().any(|p| !peer_allowed(p.ip(), a.local) || p.is_ipv4() != a.relayed.is_ipv4()) {
                    return Some(fail(403, "Forbidden"));
                }
                let until = Instant::now() + Duration::from_secs(PERMISSION_SECS);
                let mut perms = a.perms.lock().unwrap();
                for p in peers {
                    perms.insert(p.ip(), until);
                }
                Some(ok().finish(Some(&key)))
            }
            CHANNEL_BIND => {
                let ch = msg.get(A_CHANNEL).filter(|v| v.len() >= 2).map(|v| u16::from_be_bytes([v[0], v[1]])).unwrap_or(0);
                let Some(peer) = msg.peers().first().copied() else { return Some(fail(400, "Bad Request")) };
                if !(0x4000..=0x4FFF).contains(&ch) {
                    return Some(fail(400, "Bad Request"));
                }
                if !peer_allowed(peer.ip(), a.local) || peer.is_ipv4() != a.relayed.is_ipv4() {
                    return Some(fail(403, "Forbidden"));
                }
                let mut chans = a.channels.lock().unwrap();
                // A channel names one peer, and a peer has one channel.
                if chans.iter().any(|(c, (p, _))| (*c == ch && *p != peer) || (*c != ch && *p == peer)) {
                    return Some(fail(400, "Bad Request"));
                }
                chans.insert(ch, (peer, Instant::now() + Duration::from_secs(CHANNEL_SECS)));
                drop(chans);
                a.perms.lock().unwrap().insert(peer.ip(), Instant::now() + Duration::from_secs(PERMISSION_SECS));
                Some(ok().finish(Some(&key)))
            }
            _ => None,
        }
    }

    fn send_indication(&self, tcp: bool, client: SocketAddr, msg: &Message) {
        let Some(a) = self.allocs.lock().unwrap().get(&(tcp, client)).cloned() else { return };
        let (Some(peer), Some(data)) = (msg.peers().first().copied(), msg.get(A_DATA)) else { return };
        if a.permitted(peer.ip()) {
            a.bytes.fetch_add(data.len() as u64, Ordering::Relaxed);
            let _ = a.relay.send_to(data, peer);
        }
    }

    fn allocate(&self, msg: &Message, client: SocketAddr, back: &Back, ctx: &Ctx, user: &str, key: &[u8]) -> Result<Vec<u8>, (u16, &'static str)> {
        let tcp = back.tcp();
        if msg.get(A_TRANSPORT).is_none_or(|v| v.first() != Some(&17)) {
            return Err((442, "Unsupported Transport Protocol"));
        }
        let v6 = match msg.get(A_FAMILY).and_then(|v| v.first()) {
            None | Some(1) => false,
            Some(2) => true,
            _ => return Err((440, "Address Family not Supported")),
        };
        {
            let allocs = self.allocs.lock().unwrap();
            if allocs.contains_key(&(tcp, client)) {
                return Err((437, "Allocation Mismatch"));
            }
            if allocs.len() >= MAX_ALLOCATIONS || allocs.values().filter(|a| a.user == user).count() >= PER_USER {
                return Err((486, "Allocation Quota Reached"));
            }
        }
        // The relay's address as peers see it: the public address in the settings, the address the
        // client reached (TCP), otherwise this computer's address toward the network.
        let local_client = client.ip().is_loopback();
        let ip = if local_client {
            if v6 { IpAddr::V6(Ipv6Addr::LOCALHOST) } else { IpAddr::V4(Ipv4Addr::LOCALHOST) }
        } else {
            ctx.public
                .filter(|p| p.is_ipv6() == v6)
                .or(ctx.local.filter(|l| l.is_ipv6() == v6 && !l.is_unspecified() && !l.is_loopback()))
                .or_else(|| crate::admin::addresses().iter().filter_map(|a| a.parse::<IpAddr>().ok()).find(|a| a.is_ipv6() == v6 && !a.is_loopback()))
                .ok_or((440, "Address Family not Supported"))?
        };
        let sock = crate::sip::rtp_socket(ip, ctx.port_min, ctx.port_max).map_err(|_| (508, "Insufficient Capacity"))?;
        let port = sock.local_addr().map_err(|_| (508, "Insufficient Capacity"))?.port();
        let relayed = SocketAddr::new(ip, port);
        let secs = msg.get(A_LIFETIME).filter(|v| v.len() == 4).map(|v| u64::from(u32::from_be_bytes([v[0], v[1], v[2], v[3]]))).unwrap_or(DEFAULT_LIFETIME).clamp(DEFAULT_LIFETIME, MAX_LIFETIME);
        let relay = Arc::new(sock);
        let a = Arc::new(Alloc {
            user: user.to_string(),
            relay: relay.clone(),
            relayed,
            back: back.clone(),
            expires: Mutex::new(Instant::now() + Duration::from_secs(secs)),
            perms: Mutex::new(HashMap::new()),
            channels: Mutex::new(HashMap::new()),
            alive: AtomicBool::new(true),
            bytes: std::sync::atomic::AtomicU64::new(0),
            local: local_client,
        });
        self.allocs.lock().unwrap().insert((tcp, client), a.clone());
        std::thread::spawn(move || relay_loop(a));
        Ok(Builder::new(kind_of(ALLOCATE, 2), &msg.tid).address(A_RELAYED, relayed).address(A_MAPPED, client).attr(A_LIFETIME, &(secs as u32).to_be_bytes()).attr(A_SOFTWARE, b"MyNetMeetingServer").finish(Some(key)))
    }
}

/// Peers the relay may send to: not this computer's loopback (unless the client is on it too), not
/// the unspecified, multicast or broadcast addresses.
fn peer_allowed(ip: IpAddr, local_client: bool) -> bool {
    if ip.is_unspecified() || ip.is_multicast() {
        return false;
    }
    if ip.is_loopback() {
        return local_client;
    }
    match ip {
        IpAddr::V4(v4) => !v4.is_broadcast() && v4.octets()[0] != 0,
        IpAddr::V6(_) => true,
    }
}

/// What the peers send to an allocation's relay port goes back to its client.
fn relay_loop(a: Arc<Alloc>) {
    let _ = a.relay.set_read_timeout(Some(Duration::from_millis(250)));
    let mut buf = vec![0u8; 65536];
    while a.alive.load(Ordering::Relaxed) {
        let Ok((n, from)) = crate::wait::recv_from(&a.relay, &mut buf) else { continue };
        if !a.permitted(from.ip()) {
            continue;
        }
        a.bytes.fetch_add(n as u64, Ordering::Relaxed);
        let channel = a.channels.lock().unwrap().iter().find(|(_, (p, t))| *p == from && *t > Instant::now()).map(|(c, _)| *c);
        let out = match channel {
            Some(ch) => channel_data(ch, &buf[..n], a.back.tcp()),
            None => {
                let tid: [u8; 12] = rand::random();
                Builder::new(kind_of(DATA, 1), &tid).address(A_PEER, from).attr(A_DATA, &buf[..n]).finish(None)
            }
        };
        a.back.send(out);
    }
}

fn ctx_of(hub: &Hub, local: Option<IpAddr>) -> Ctx {
    let cfg = hub.cfg();
    let public = [cfg.turn_address.as_str(), cfg.sip_address.as_str()].iter().find_map(|s| s.parse::<IpAddr>().ok());
    Ctx { public, local, port_min: cfg.rtp_port_min, port_max: cfg.rtp_port_max }
}

/// A STUN/TURN datagram on the meeting port's UDP side; the answer, if any.
pub fn udp(hub: &Hub, sock: &Arc<UdpSocket>, from: SocketAddr, data: &[u8]) -> Option<Vec<u8>> {
    let back = Back::Udp(sock.clone(), from);
    hub.turn.handle(data, from, &back, &ctx_of(hub, None))
}

/// The length of the first whole STUN or ChannelData message in a TCP stream's buffer.
pub fn frame_len(buf: &[u8]) -> Option<usize> {
    if buf.len() < 4 {
        return None;
    }
    let len = u16::from_be_bytes([buf[2], buf[3]]) as usize;
    let total = if (0x40..=0x7F).contains(&buf[0]) { (4 + len).div_ceil(4) * 4 } else { 20 + len };
    (buf.len() >= total).then_some(total)
}

/// A TCP connection that speaks TURN (its first byte was 0x00): messages in, answers and relayed data out.
pub fn serve_tcp(hub: Arc<Hub>, mut conn: crate::conn::Conn, local: Option<IpAddr>) {
    let client = conn.peer;
    let (tx, rx): (Sender<Vec<u8>>, Receiver<Vec<u8>>) = std::sync::mpsc::channel();
    let back = Back::Tcp(tx);
    let mut last = Instant::now();
    loop {
        match conn.fill() {
            Ok(true) => last = Instant::now(),
            Ok(false) => {}
            Err(_) => break,
        }
        while let Some(n) = frame_len(&conn.buf) {
            let frame = conn.take(n);
            if !hub.cfg().turn {
                continue;
            }
            if let Some(reply) = hub.turn.handle(&frame, client, &back, &ctx_of(&hub, local)) {
                if conn.send(&reply).is_err() {
                    hub.turn.drop_client(true, client);
                    return;
                }
            }
        }
        if conn.buf.len() > 70_000 {
            break;
        }
        let mut out = Vec::new();
        for d in rx.try_iter() {
            out.extend_from_slice(&d);
            if out.len() > 256 * 1024 {
                break;
            }
        }
        if !out.is_empty() && conn.send(&out).is_err() {
            break;
        }
        // An allocation lives at most an hour without a refresh; a silent connection longer than that is gone.
        if last.elapsed() > Duration::from_secs(MAX_LIFETIME + 60) || !hub.listening.load(Ordering::SeqCst) {
            break;
        }
    }
    hub.turn.drop_client(true, client);
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[test]
    fn hashes_match_known_answers() {
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        assert_eq!(hex(&md5(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hex(&md5(b"The quick brown fox jumps over the lazy dog")), "9e107d9d372bb6826bd81d3542a419d6");
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    /// A small TURN client for the tests: it does what a browser does.
    pub struct Client {
        pub user: String,
        pub pass: String,
        pub realm: String,
        pub nonce: String,
    }

    impl Client {
        pub fn key(&self) -> Vec<u8> {
            md5(format!("{}:{}:{}", self.user, self.realm, self.pass).as_bytes()).to_vec()
        }

        pub fn request(&self, method: u16, attrs: &[(u16, Vec<u8>)], peer: Option<SocketAddr>) -> Vec<u8> {
            let tid: [u8; 12] = rand::random();
            let mut b = Builder::new(kind_of(method, 0), &tid);
            for (t, v) in attrs {
                b = b.attr(*t, v);
            }
            if let Some(p) = peer {
                b = b.address(A_PEER, p);
            }
            if self.nonce.is_empty() {
                return b.finish(None);
            }
            b.attr(A_USERNAME, self.user.as_bytes()).attr(A_REALM, self.realm.as_bytes()).attr(A_NONCE, self.nonce.as_bytes()).finish(Some(&self.key()))
        }
    }

    fn ctx() -> Ctx {
        Ctx { public: None, local: None, port_min: 0, port_max: 0 }
    }

    #[test]
    fn allocate_permission_send_and_channel_over_udp() {
        let turn = Turn::new();
        let (user, pass) = turn.credentials(7, 3600);
        let me = Arc::new(UdpSocket::bind("127.0.0.1:0").unwrap());
        me.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let my_addr = me.local_addr().unwrap();
        let back = Back::Udp(me.clone(), my_addr);
        let mut c = Client { user, pass, realm: String::new(), nonce: String::new() };
        // No credentials yet: 401 with realm and nonce.
        let r = Message::parse(&turn.handle(&c.request(ALLOCATE, &[(A_TRANSPORT, vec![17, 0, 0, 0])], None), my_addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!((r.class(), r.get(A_ERROR).unwrap()[2..4].to_vec()), (3, vec![4, 1]));
        c.realm = r.text(A_REALM);
        c.nonce = r.text(A_NONCE);
        // A wrong password is refused.
        let wrong = Client { pass: "nope".into(), ..Client { user: c.user.clone(), pass: String::new(), realm: c.realm.clone(), nonce: c.nonce.clone() } };
        let r = Message::parse(&turn.handle(&wrong.request(ALLOCATE, &[(A_TRANSPORT, vec![17, 0, 0, 0])], None), my_addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.class(), 3);
        let r = Message::parse(&turn.handle(&c.request(ALLOCATE, &[(A_TRANSPORT, vec![17, 0, 0, 0])], None), my_addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.class(), 2, "allocated");
        assert!(r.integrity_ok(&c.key()), "the answer is signed with the same key");
        let relayed = xor_address(r.get(A_RELAYED).unwrap(), &r.tid).unwrap();
        assert_eq!(xor_address(r.get(A_MAPPED).unwrap(), &r.tid).unwrap(), my_addr);
        // A peer: nothing passes before a permission.
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        peer.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let peer_addr = peer.local_addr().unwrap();
        let r = Message::parse(&turn.handle(&c.request(CREATE_PERMISSION, &[], Some(peer_addr)), my_addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.class(), 2, "permission");
        // Send indication → the peer gets the bytes from the relayed address.
        let tid: [u8; 12] = rand::random();
        let ind = Builder::new(kind_of(SEND, 1), &tid).address(A_PEER, peer_addr).attr(A_DATA, b"hello peer").finish(None);
        assert!(turn.handle(&ind, my_addr, &back, &ctx()).is_none());
        let mut buf = [0u8; 1500];
        let (n, from) = peer.recv_from(&mut buf).unwrap();
        assert_eq!((&buf[..n], from.port()), (&b"hello peer"[..], relayed.port()));
        // The peer answers → a Data indication reaches the client.
        peer.send_to(b"hi back", relayed).unwrap();
        let (n, _) = me.recv_from(&mut buf).unwrap();
        let d = Message::parse(&buf[..n]).unwrap();
        assert_eq!((d.method(), d.class(), d.get(A_DATA).unwrap()), (DATA, 1, &b"hi back"[..]));
        // A channel: ChannelData both ways.
        let r = Message::parse(&turn.handle(&c.request(CHANNEL_BIND, &[(A_CHANNEL, vec![0x40, 0x01, 0, 0])], Some(peer_addr)), my_addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.class(), 2, "channel bound");
        assert!(turn.handle(&channel_data(0x4001, b"via channel", false), my_addr, &back, &ctx()).is_none());
        let (n, _) = peer.recv_from(&mut buf).unwrap();
        assert_eq!(&buf[..n], b"via channel");
        peer.send_to(b"channel back", relayed).unwrap();
        let (n, _) = me.recv_from(&mut buf).unwrap();
        assert_eq!(&buf[..n], &channel_data(0x4001, b"channel back", false)[..]);
        // A peer without a permission is not heard.
        let stranger = UdpSocket::bind("127.0.0.2:0").or_else(|_| UdpSocket::bind("0.0.0.0:0")).unwrap();
        let _ = stranger.send_to(b"spam", relayed);
        me.set_read_timeout(Some(Duration::from_millis(300))).unwrap();
        assert!(me.recv_from(&mut buf).is_err(), "no permission, nothing relayed");
        assert_eq!(turn.allocations(), 1);
        // Refresh with lifetime 0 ends it.
        let r = Message::parse(&turn.handle(&c.request(REFRESH, &[(A_LIFETIME, 0u32.to_be_bytes().to_vec())], None), my_addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.class(), 2);
        assert_eq!(turn.allocations(), 0);
    }

    #[test]
    fn expired_credentials_and_forbidden_peers() {
        let turn = Turn::new();
        let me = Arc::new(UdpSocket::bind("127.0.0.1:0").unwrap());
        let addr = me.local_addr().unwrap();
        let back = Back::Udp(me.clone(), addr);
        let expired = "1:3".to_string();
        let mut c = Client { pass: turn.password(&expired), user: expired, realm: REALM.into(), nonce: turn.nonce() };
        let r = Message::parse(&turn.handle(&c.request(ALLOCATE, &[(A_TRANSPORT, vec![17, 0, 0, 0])], None), addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.get(A_ERROR).unwrap()[2..4].to_vec(), vec![4, 1], "an old user name is refused");
        let (user, pass) = turn.credentials(3, 60);
        c.user = user;
        c.pass = pass;
        c.nonce = "0-000000000000".into();
        let r = Message::parse(&turn.handle(&c.request(ALLOCATE, &[(A_TRANSPORT, vec![17, 0, 0, 0])], None), addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.get(A_ERROR).unwrap()[2..4].to_vec(), vec![4, 38], "a stale nonce");
        c.nonce = r.text(A_NONCE);
        let r = Message::parse(&turn.handle(&c.request(ALLOCATE, &[(A_TRANSPORT, vec![6, 0, 0, 0])], None), addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.get(A_ERROR).unwrap()[2..4].to_vec(), vec![4, 42], "TCP relaying is not offered");
        let r = Message::parse(&turn.handle(&c.request(ALLOCATE, &[(A_TRANSPORT, vec![17, 0, 0, 0])], None), addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.class(), 2);
        let bad: SocketAddr = "224.0.0.1:5000".parse().unwrap();
        let r = Message::parse(&turn.handle(&c.request(CREATE_PERMISSION, &[], Some(bad)), addr, &back, &ctx()).unwrap()).unwrap();
        assert_eq!(r.get(A_ERROR).unwrap()[2..4].to_vec(), vec![4, 3], "multicast peers are forbidden");
        assert!(!peer_allowed("127.0.0.1".parse().unwrap(), false) && peer_allowed("127.0.0.1".parse().unwrap(), true));
        assert!(!peer_allowed("0.0.0.0".parse().unwrap(), true) && peer_allowed("10.1.2.3".parse().unwrap(), false));
    }

    #[test]
    fn tcp_frames_are_cut_where_they_end() {
        let tid = [1u8; 12];
        let m = Builder::new(kind_of(BINDING, 0), &tid).finish(None);
        let mut buf = m.clone();
        buf.extend_from_slice(&channel_data(0x4000, b"abc", true));
        assert_eq!(frame_len(&buf), Some(m.len()));
        assert_eq!(frame_len(&buf[m.len()..]), Some(8), "ChannelData over TCP is padded to four bytes");
        assert_eq!(frame_len(&buf[..10]), None);
    }
}
