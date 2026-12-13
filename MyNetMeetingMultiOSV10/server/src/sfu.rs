//! The media router (SFU) for large meetings: instead of every window sending its camera to every
//! other window (a mesh), each window sends once, to the server, and the server forwards each
//! stream to the others in the meeting. The server is one WebRTC peer per person (DTLS-SRTP to it);
//! it does not decode anything, it passes the RTP packets on. End-to-end encrypted meetings keep
//! the mesh: the server never carries their media.
//!
//! Signaling goes over the meeting connection as `sfu` messages: the window offers first (its own
//! tracks, or "receive only"), the server answers; when someone else's track comes or goes the
//! server offers again (the window is the polite side: a crossing offer from the window is dropped).
//! Each offer and answer carries `owners`, which stream belongs to whom.

use std::collections::VecDeque;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use str0m::change::{SdpAnswer, SdpOffer, SdpPendingOffer};
use str0m::media::{Direction, KeyframeRequest, KeyframeRequestKind, MediaData, MediaKind, Mid};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, IceConnectionState, Input, Output, Rtc};

use crate::hub::Hub;

/// What the meeting side asks of the router.
pub enum Cmd {
    /// A signal from a person's window: `{ description }` or `{ candidate }`.
    Signal { person: u64, code: String, data: Value },
    /// The person left the meeting (or the meeting ended).
    Leave { person: u64 },
}

enum Msg {
    Cmd(Cmd),
    Packet { socket: usize, from: SocketAddr, data: Vec<u8> },
}

/// The router's side of the meeting connection: commands in.
pub struct Router {
    tx: Sender<Cmd>,
}

impl Router {
    pub fn send(&self, cmd: Cmd) {
        let _ = self.tx.send(cmd);
    }
}

/// One stream a person sends (an m-line of theirs).
struct TrackIn {
    origin: u64,
    mid: Mid,
    kind: MediaKind,
    stream: String,
    track: String,
}

struct TrackInEntry {
    id: Arc<TrackIn>,
    last_keyframe_request: Option<Instant>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum OutState {
    ToOpen,
    Negotiating(Mid),
    Open(Mid),
    ToStop(Mid),
    NegotiatingStop(Mid),
}

struct TrackOut {
    from: Weak<TrackIn>,
    state: OutState,
}

impl TrackOut {
    fn mid(&self) -> Option<Mid> {
        match self.state {
            OutState::ToOpen => None,
            OutState::Negotiating(m) | OutState::Open(m) | OutState::ToStop(m) | OutState::NegotiatingStop(m) => Some(m),
        }
    }
}

/// One person's connection to the router.
struct Peer {
    person: u64,
    code: String,
    rtc: Rtc,
    pending: Option<SdpPendingOffer>,
    tracks_in: Vec<TrackInEntry>,
    tracks_out: Vec<TrackOut>,
    /// The first answer went out: the router may offer from now on.
    ready: bool,
}

enum Propagated {
    Noop,
    Timeout(Instant),
    TrackOpen(Weak<TrackIn>),
    Media(Box<MediaData>),
    Keyframe(KeyframeRequest, u64, Mid),
}

/// One m-section of an SDP, as far as routing needs it.
#[derive(Debug, PartialEq)]
pub struct Section {
    pub kind: String,
    pub mid: String,
    pub sends: bool,
    pub stream: String,
    pub track: String,
}

/// The m-sections of an SDP text: kind, mid, whether that side sends, and its msid.
pub fn sections(sdp: &str) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut session_dir = "sendrecv".to_string();
    let mut dir = String::new();
    let finish = |out: &mut Vec<Section>, dir: &str, session_dir: &str| {
        if let Some(last) = out.last_mut() {
            let d = if dir.is_empty() { session_dir } else { dir };
            last.sends = (d == "sendrecv" || d == "sendonly") && !last.stream.is_empty() && last.stream != "-";
        }
    };
    for line in sdp.lines() {
        let line = line.trim_end();
        if let Some(rest) = line.strip_prefix("m=") {
            finish(&mut out, &dir, &session_dir);
            dir.clear();
            let kind = rest.split(' ').next().unwrap_or("").to_string();
            out.push(Section { kind, mid: String::new(), sends: false, stream: String::new(), track: String::new() });
            continue;
        }
        let Some(attr) = line.strip_prefix("a=") else { continue };
        let is_dir = ["sendrecv", "sendonly", "recvonly", "inactive"].contains(&attr);
        if out.is_empty() {
            if is_dir {
                session_dir = attr.to_string();
            }
            continue;
        }
        if is_dir {
            dir = attr.to_string();
        } else if let Some(mid) = attr.strip_prefix("mid:") {
            out.last_mut().unwrap().mid = mid.to_string();
        } else if let Some(msid) = attr.strip_prefix("msid:") {
            let mut parts = msid.split(' ');
            let last = out.last_mut().unwrap();
            last.stream = parts.next().unwrap_or("").to_string();
            last.track = parts.next().unwrap_or("").to_string();
        }
    }
    finish(&mut out, &dir, &session_dir);
    out
}

/// The addresses this computer offers for media: this machine's own (loopback) and the one it
/// reaches the network through (no packet is sent to find it). Browsers do not send media to a
/// loopback address, so the network address is offered even when the server serves this computer
/// only; then packets from other computers are dropped (`run`).
pub fn local_addresses() -> Vec<IpAddr> {
    let mut list = vec![IpAddr::V4(Ipv4Addr::LOCALHOST)];
    {
        let found = UdpSocket::bind(("0.0.0.0", 0)).and_then(|s| {
            s.connect(("192.0.2.1", 9))?;
            s.local_addr()
        });
        if let Ok(a) = found {
            if !a.ip().is_unspecified() && !a.ip().is_loopback() {
                list.push(a.ip());
            }
        }
    }
    list
}

/// Opens the media port on every address of `ips` (same port number; the first one picks it when 0).
pub fn open(ips: &[IpAddr], port: u16) -> std::io::Result<Vec<UdpSocket>> {
    let mut out = Vec::new();
    let mut port = port;
    for ip in ips {
        match UdpSocket::bind((*ip, port)) {
            Ok(s) => {
                port = s.local_addr()?.port();
                out.push(s);
            }
            Err(e) if out.is_empty() => return Err(e),
            Err(_) => {}
        }
    }
    Ok(out)
}

/// Starts the router on the given sockets; it stops when the hub's sockets change (generation).
pub fn start(hub: &Arc<Hub>, sockets: Vec<UdpSocket>, generation: u64, public: bool) -> Router {
    str0m::crypto::from_feature_flags().install_process_default();
    let (tx_cmd, rx_cmd) = mpsc::channel::<Cmd>();
    let (tx, rx) = mpsc::channel::<Msg>();
    let addrs: Vec<SocketAddr> = sockets.iter().filter_map(|s| s.local_addr().ok()).collect();
    let mut senders = Vec::new();
    for (i, sock) in sockets.into_iter().enumerate() {
        let Ok(send) = sock.try_clone() else { continue };
        senders.push(send);
        let tx = tx.clone();
        let h = Arc::downgrade(hub);
        std::thread::spawn(move || {
            let _ = sock.set_read_timeout(Some(Duration::from_millis(250)));
            let mut buf = vec![0u8; 2000];
            loop {
                if h.upgrade().is_none_or(|h| h.generation.load(Ordering::SeqCst) != generation) {
                    return;
                }
                match sock.recv_from(&mut buf) {
                    Ok((n, from)) => {
                        if tx.send(Msg::Packet { socket: i, from, data: buf[..n].to_vec() }).is_err() {
                            return;
                        }
                    }
                    Err(e) if crate::conn::is_timeout(&e) => {}
                    Err(_) => std::thread::sleep(Duration::from_millis(5)),
                }
            }
        });
    }
    // Commands come in through their own channel and are moved onto the loop's.
    {
        let tx = tx.clone();
        std::thread::spawn(move || {
            while let Ok(c) = rx_cmd.recv() {
                if tx.send(Msg::Cmd(c)).is_err() {
                    return;
                }
            }
        });
    }
    let h = Arc::downgrade(hub);
    std::thread::spawn(move || run(h, generation, rx, senders, addrs, public));
    Router { tx: tx_cmd }
}

fn send_to(hub: &Weak<Hub>, person: u64, v: Value) {
    if let Some(h) = hub.upgrade() {
        h.send_to(person, &v);
    }
}

fn run(hub: Weak<Hub>, generation: u64, rx: Receiver<Msg>, sockets: Vec<UdpSocket>, addrs: Vec<SocketAddr>, public: bool) {
    let mut peers: Vec<Peer> = Vec::new();
    let mut queue: VecDeque<(u64, String, Propagated)> = VecDeque::new();
    loop {
        if hub.upgrade().is_none_or(|h| h.generation.load(Ordering::SeqCst) != generation) {
            return;
        }
        // People whose connection died: they offer again when their window notices.
        let dead: Vec<u64> = peers.iter().filter(|p| !p.rtc.is_alive()).map(|p| p.person).collect();
        if !dead.is_empty() {
            peers.retain(|p| p.rtc.is_alive());
            for person in dead {
                send_to(&hub, person, json!({ "t": "sfu", "data": { "closed": true } }));
            }
        }
        let mut timeout = Instant::now() + Duration::from_millis(100);
        for peer in peers.iter_mut() {
            let t = poll(peer, &mut queue, &sockets, &addrs, &hub);
            timeout = timeout.min(t);
        }
        if let Some((origin, code, p)) = queue.pop_front() {
            propagate(origin, &code, p, &mut peers);
            continue;
        }
        let wait = timeout.saturating_duration_since(Instant::now()).max(Duration::from_millis(1));
        match rx.recv_timeout(wait) {
            Ok(Msg::Cmd(Cmd::Signal { person, code, data })) => signal(&mut peers, person, code, &data, &addrs, &hub, &mut queue),
            Ok(Msg::Cmd(Cmd::Leave { person })) => {
                if let Some(i) = peers.iter().position(|p| p.person == person) {
                    let mut p = peers.remove(i);
                    p.rtc.disconnect();
                }
            }
            Ok(Msg::Packet { socket, from, data }) => {
                let Some(dest) = addrs.get(socket).copied() else { continue };
                // This computer only: nothing from elsewhere.
                if !public && !from.ip().is_loopback() && !addrs.iter().any(|a| a.ip() == from.ip()) {
                    continue;
                }
                let Ok(contents) = data.as_slice().try_into() else { continue };
                let input = Input::Receive(Instant::now(), Receive { proto: Protocol::Udp, source: from, destination: dest, contents });
                if std::env::var("MYMEET_SFU_DEBUG").is_ok() {
                    eprintln!("sfu: {} bytes from {from} to {dest}, accepted: {}", data.len(), peers.iter().any(|p| p.rtc.accepts(&input)));
                }
                if let Some(p) = peers.iter_mut().find(|p| p.rtc.accepts(&input)) {
                    if p.rtc.handle_input(input).is_err() {
                        p.rtc.disconnect();
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let now = Instant::now();
        for p in &mut peers {
            if p.rtc.is_alive() && p.rtc.handle_input(Input::Timeout(now)).is_err() {
                p.rtc.disconnect();
            }
        }
    }
}

/// Who sends which stream in the person's meeting.
fn owners(peers: &[Peer], code: &str) -> Value {
    let mut map = serde_json::Map::new();
    for p in peers.iter().filter(|p| p.code == code) {
        for t in &p.tracks_in {
            map.insert(t.id.stream.clone(), json!(p.person));
        }
    }
    Value::Object(map)
}

fn signal(peers: &mut Vec<Peer>, person: u64, code: String, data: &Value, addrs: &[SocketAddr], hub: &Weak<Hub>, queue: &mut VecDeque<(u64, String, Propagated)>) {
    if let Some(d) = data.get("description") {
        let kind = d.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let sdp = d.get("sdp").and_then(|x| x.as_str()).unwrap_or("");
        if kind == "offer" {
            let Ok(offer) = SdpOffer::from_sdp_string(sdp) else { return };
            let index = match peers.iter().position(|p| p.person == person) {
                Some(i) if peers[i].code == code => i,
                found => {
                    if let Some(i) = found {
                        peers.remove(i);
                    }
                    let mut rtc = Rtc::builder().build(Instant::now());
                    for a in addrs {
                        if let Ok(c) = Candidate::host(*a, "udp") {
                            rtc.add_local_candidate(c);
                        }
                    }
                    peers.push(Peer { person, code: code.clone(), rtc, pending: None, tracks_in: Vec::new(), tracks_out: Vec::new(), ready: false });
                    // Everyone else's streams, to be offered once the first answer is out.
                    let idx = peers.len() - 1;
                    let others: Vec<Weak<TrackIn>> = peers.iter().filter(|p| p.code == code && p.person != person).flat_map(|p| p.tracks_in.iter().map(|t| Arc::downgrade(&t.id))).collect();
                    for w in others {
                        peers[idx].tracks_out.push(TrackOut { from: w, state: OutState::ToOpen });
                    }
                    idx
                }
            };
            // The router's own offer is out: the window's crossing offer loses (it takes ours).
            if peers[index].pending.is_some() {
                return;
            }
            let p = &mut peers[index];
            let Ok(answer) = p.rtc.sdp_api().accept_offer(offer) else { return };
            for t in &mut p.tracks_out {
                match t.state {
                    OutState::Negotiating(_) => t.state = OutState::ToOpen,
                    OutState::NegotiatingStop(m) => t.state = OutState::ToStop(m),
                    _ => {}
                }
            }
            // What this person sends now: new streams open for the others, stopped ones close.
            let sending: Vec<Section> = sections(sdp).into_iter().filter(|s| s.sends && (s.kind == "audio" || s.kind == "video")).collect();
            p.tracks_in.retain(|t| sending.iter().any(|s| s.mid == t.id.mid.to_string() && s.stream == t.id.stream && s.track == t.id.track));
            for s in sending {
                if p.tracks_in.iter().any(|t| t.id.mid.to_string() == s.mid) {
                    continue;
                }
                let kind = if s.kind == "audio" { MediaKind::Audio } else { MediaKind::Video };
                let id = Arc::new(TrackIn { origin: person, mid: Mid::from(s.mid.as_str()), kind, stream: s.stream, track: s.track });
                queue.push_back((person, code.clone(), Propagated::TrackOpen(Arc::downgrade(&id))));
                p.tracks_in.push(TrackInEntry { id, last_keyframe_request: None });
            }
            p.ready = true;
            let who = owners(peers, &code);
            send_to(hub, person, json!({ "t": "sfu", "data": { "description": { "type": "answer", "sdp": answer.to_sdp_string() } }, "owners": who }));
        } else if kind == "answer" {
            let Some(p) = peers.iter_mut().find(|p| p.person == person) else { return };
            let Ok(answer) = SdpAnswer::from_sdp_string(sdp) else { return };
            let Some(pending) = p.pending.take() else { return };
            if p.rtc.sdp_api().accept_answer(pending, answer).is_err() {
                return;
            }
            let mut opened = Vec::new();
            for t in &mut p.tracks_out {
                if let OutState::Negotiating(m) = t.state {
                    t.state = OutState::Open(m);
                    if let Some(from) = t.from.upgrade() {
                        if from.kind == MediaKind::Video {
                            opened.push((from.origin, from.mid));
                        }
                    }
                }
            }
            p.tracks_out.retain(|t| !matches!(t.state, OutState::NegotiatingStop(_)));
            // The new viewer needs a key frame to start from.
            for (origin, mid) in opened {
                if let Some(o) = peers.iter_mut().find(|x| x.person == origin) {
                    o.keyframe(mid, KeyframeRequestKind::Pli, true);
                }
            }
        }
    } else if let Some(c) = data.get("candidate") {
        let text = c.get("candidate").and_then(|x| x.as_str()).unwrap_or("");
        let text = text.strip_prefix("a=").unwrap_or(text);
        if text.is_empty() {
            return;
        }
        if let (Some(p), Ok(cand)) = (peers.iter_mut().find(|p| p.person == person), Candidate::from_sdp_string(text)) {
            p.rtc.add_remote_candidate(cand);
        }
    }
}

fn poll(p: &mut Peer, queue: &mut VecDeque<(u64, String, Propagated)>, sockets: &[UdpSocket], addrs: &[SocketAddr], hub: &Weak<Hub>) -> Instant {
    loop {
        if !p.rtc.is_alive() {
            return Instant::now();
        }
        if p.negotiate(hub) {
            continue;
        }
        let out = match p.rtc.poll_output() {
            Ok(o) => o,
            Err(_) => {
                p.rtc.disconnect();
                return Instant::now();
            }
        };
        let prop = match out {
            Output::Transmit(t) => {
                let i = addrs.iter().position(|a| *a == t.source).unwrap_or(0);
                if let Some(s) = sockets.get(i) {
                    let _ = s.send_to(&t.contents, t.destination);
                }
                Propagated::Noop
            }
            Output::Timeout(t) => Propagated::Timeout(t),
            Output::Event(e) => match e {
                Event::IceConnectionStateChange(IceConnectionState::Disconnected) => {
                    p.rtc.disconnect();
                    Propagated::Noop
                }
                Event::MediaData(d) => {
                    if !d.contiguous {
                        p.keyframe(d.mid, KeyframeRequestKind::Fir, false);
                    }
                    Propagated::Media(Box::new(d))
                }
                Event::KeyframeRequest(req) => {
                    let from = p.tracks_out.iter().find(|t| t.mid() == Some(req.mid)).and_then(|t| t.from.upgrade());
                    match from {
                        Some(f) => Propagated::Keyframe(req, f.origin, f.mid),
                        None => Propagated::Noop,
                    }
                }
                _ => Propagated::Noop,
            },
        };
        match prop {
            Propagated::Timeout(t) => return t,
            Propagated::Noop => {}
            other => queue.push_back((p.person, p.code.clone(), other)),
        }
    }
}

fn propagate(origin: u64, code: &str, prop: Propagated, peers: &mut [Peer]) {
    match prop {
        Propagated::TrackOpen(w) => {
            for p in peers.iter_mut().filter(|p| p.code == code && p.person != origin) {
                p.tracks_out.push(TrackOut { from: w.clone(), state: OutState::ToOpen });
            }
        }
        Propagated::Media(data) => {
            for p in peers.iter_mut().filter(|p| p.code == code && p.person != origin) {
                p.forward(origin, &data);
            }
        }
        Propagated::Keyframe(req, source, mid) => {
            if let Some(p) = peers.iter_mut().find(|p| p.person == source) {
                if let Some(mut w) = p.rtc.writer(mid) {
                    let _ = w.request_keyframe(None, req.kind);
                }
            }
        }
        Propagated::Noop | Propagated::Timeout(_) => {}
    }
}

impl Peer {
    /// Asks this person's camera for a key frame (at most once a second unless `force`).
    fn keyframe(&mut self, mid: Mid, kind: KeyframeRequestKind, force: bool) {
        let Some(entry) = self.tracks_in.iter_mut().find(|t| t.id.mid == mid) else { return };
        if !force && entry.last_keyframe_request.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
            return;
        }
        entry.last_keyframe_request = Some(Instant::now());
        if let Some(mut w) = self.rtc.writer(mid) {
            let _ = w.request_keyframe(None, kind);
        }
    }

    /// Offers the streams that came or went since the last offer (one negotiation at a time).
    fn negotiate(&mut self, hub: &Weak<Hub>) -> bool {
        if !self.ready || self.pending.is_some() {
            return false;
        }
        for t in &mut self.tracks_out {
            if let OutState::Open(m) = t.state {
                if t.from.upgrade().is_none() {
                    t.state = OutState::ToStop(m);
                }
            }
        }
        self.tracks_out.retain(|t| !(t.state == OutState::ToOpen && t.from.upgrade().is_none()));
        let mut change = self.rtc.sdp_api();
        for t in &mut self.tracks_out {
            match t.state {
                OutState::ToOpen => {
                    if let Some(from) = t.from.upgrade() {
                        let mid = change.add_media(from.kind, Direction::SendOnly, Some(from.stream.clone()), Some(from.track.clone()), None);
                        t.state = OutState::Negotiating(mid);
                    }
                }
                OutState::ToStop(m) => {
                    change.stop_media(m);
                    t.state = OutState::NegotiatingStop(m);
                }
                _ => {}
            }
        }
        if !change.has_changes() {
            return false;
        }
        let Some((offer, pending)) = change.apply() else { return false };
        self.pending = Some(pending);
        // Owners: everyone whose stream this offer carries.
        let mut map = serde_json::Map::new();
        for t in &self.tracks_out {
            if let Some(f) = t.from.upgrade() {
                map.insert(f.stream.clone(), json!(f.origin));
            }
        }
        send_to(hub, self.person, json!({ "t": "sfu", "data": { "description": { "type": "offer", "sdp": offer.to_sdp_string() } }, "owners": Value::Object(map) }));
        true
    }

    fn forward(&mut self, origin: u64, data: &MediaData) {
        let Some(mid) = self.tracks_out.iter().find(|o| o.from.upgrade().is_some_and(|i| i.origin == origin && i.mid == data.mid)).and_then(|o| match o.state {
            OutState::Open(m) => Some(m),
            _ => None,
        }) else {
            return;
        };
        let Some(writer) = self.rtc.writer(mid) else { return };
        let Some(pt) = writer.match_params(data.params) else { return };
        if writer.write(pt, data.network_time, data.time, data.data.clone()).is_err() {
            self.rtc.disconnect();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sections_say_who_sends_what() {
        let sdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0 1 2\r\n\
m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\na=sendrecv\r\na=msid:camA trackA\r\n\
m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\na=recvonly\r\na=msid:- trackX\r\n\
m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:2\r\na=sendonly\r\na=msid:screen trackS\r\n";
        let s = sections(sdp);
        assert_eq!(s.len(), 3);
        assert_eq!((s[0].kind.as_str(), s[0].mid.as_str(), s[0].sends, s[0].stream.as_str()), ("audio", "0", true, "camA"));
        assert!(!s[1].sends, "a receive-only line sends nothing");
        assert_eq!((s[2].sends, s[2].stream.as_str(), s[2].track.as_str()), (true, "screen", "trackS"));
    }

    #[test]
    fn the_loopback_address_is_always_offered() {
        assert_eq!(local_addresses()[0], IpAddr::V4(Ipv4Addr::LOCALHOST));
    }
}
