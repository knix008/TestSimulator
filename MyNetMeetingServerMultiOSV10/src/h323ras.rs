//! H.323 gatekeeper registration (RAS: H.225.0 on UDP, port 1719 by default).
//!
//! With the setting `h323Gatekeeper` (host[:port]) the server registers there under its aliases
//! (`h323Alias`: comma-separated; digits are dialled digits, anything else an H.323 ID; empty: the
//! server's name) with its call signalling address, keeps the registration alive (lightweight RRQ
//! before half of the time to live is over), asks admission for each call (ARQ; for a call out to an
//! alias alone, the gatekeeper says where it goes), says when a call ends (DRQ), answers the
//! gatekeeper's information requests (IRR) and unregistration (UCF, then registers again), and
//! unregisters when the server stops (URQ).

use crate::h323::{endpoint, h225_address, H225_PROTOCOL};
use crate::hub::Hub;
use crate::per::schema;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const RAS: &str = "H323-MESSAGES.RasMessage";
pub const DEFAULT_PORT: u16 = 1719;

/// The registration as it is now, for the console.
#[derive(Clone, Debug, Default)]
pub struct RasState {
    /// "" (no gatekeeper), "registering", "registered", "rejected", "noAnswer".
    pub status: String,
    pub endpoint_id: String,
    pub gatekeeper_id: String,
    pub reason: String,
}

struct Request {
    name: String,
    body: Value,
    reply: Sender<Result<(String, Value), String>>,
}

pub struct Ras {
    tx: Mutex<Sender<Request>>,
    pub state: Mutex<RasState>,
    /// Another registration took over (the settings changed), or the server stopped.
    pub stop: AtomicBool,
    /// The registration has ended (unregistered).
    done: AtomicBool,
}

impl Ras {
    /// Sends a request (the sequence number filled in) and waits for its answer.
    pub fn ask(&self, name: &str, body: Value) -> Result<(String, Value), String> {
        let (tx, rx) = channel();
        self.tx.lock().unwrap().send(Request { name: name.into(), body, reply: tx }).map_err(|_| "ras.stopped".to_string())?;
        rx.recv_timeout(Duration::from_secs(8)).map_err(|_| "ras.noAnswer".to_string())?
    }

    pub fn registered(&self) -> Option<RasState> {
        let s = self.state.lock().unwrap();
        (s.status == "registered").then(|| s.clone())
    }
}

/// The aliases of the setting: digits are dialled digits, anything else an H.323 ID.
pub fn aliases(setting: &str, name: &str) -> Vec<Value> {
    let mut out: Vec<Value> = setting
        .split(',')
        .map(str::trim)
        .filter(|a| !a.is_empty())
        .map(|a| if a.chars().all(|c| c.is_ascii_digit() || c == '#' || c == '*') { json!({ "dialledDigits": a }) } else { json!({ "h323-ID": a.chars().take(256).collect::<String>() }) })
        .collect();
    if out.is_empty() {
        out.push(json!({ "h323-ID": name.chars().take(256).collect::<String>() }));
    }
    out
}

/// host[:port] of the gatekeeper.
pub fn resolve(setting: &str) -> Option<SocketAddr> {
    crate::h323::resolve(setting, DEFAULT_PORT)
}

fn vendor() -> Value {
    endpoint()["vendor"].clone()
}

/// Admission for a call (ARQ): Ok(the address the call goes to, when the gatekeeper says), or why
/// not. Without a registration: Ok(None) at once.
#[allow(clippy::too_many_arguments)]
pub fn admission(hub: &Hub, answer: bool, crv: u16, conference: &Value, call_id: &Value, dest: &[Value], dest_addr: Option<SocketAddr>, src_addr: Option<SocketAddr>) -> Result<Option<SocketAddr>, String> {
    let Some(ras) = hub.ras.lock().unwrap().clone() else { return Ok(None) };
    let Some(reg) = ras.registered() else { return Ok(None) };
    let cfg = hub.cfg();
    let mut arq = json!({
        "callType": { "pointToPoint": null }, "callModel": { "direct": null }, "endpointIdentifier": reg.endpoint_id,
        "srcInfo": aliases(&cfg.h323_alias, &cfg.name), "bandWidth": 7680, "callReferenceValue": crv, "conferenceID": conference,
        "activeMC": false, "answerCall": answer, "canMapAlias": true, "callIdentifier": { "guid": call_id }, "willSupplyUUIEs": false,
    });
    if !reg.gatekeeper_id.is_empty() {
        arq["gatekeeperIdentifier"] = Value::from(reg.gatekeeper_id.clone());
    }
    if !dest.is_empty() {
        arq["destinationInfo"] = Value::from(dest.to_vec());
    }
    if let Some(a) = dest_addr {
        arq["destCallSignalAddress"] = h225_address(a);
    }
    if let Some(a) = src_addr {
        arq["srcCallSignalAddress"] = h225_address(a);
    }
    match ras.ask("admissionRequest", arq)? {
        (k, v) if k == "admissionConfirm" => Ok(crate::h323::from_h225_address(&v["destCallSignalAddress"])),
        (k, v) if k == "admissionReject" => Err(format!("ras.rejected {}", v["rejectReason"].as_object().and_then(|o| o.keys().next().cloned()).unwrap_or_default())),
        (k, _) => Err(format!("ras.unexpected {k}")),
    }
}

/// The call ended (DRQ); nothing without a registration.
pub fn disengage(hub: &Hub, answered: bool, crv: u16, conference: &Value, call_id: &Value) {
    let Some(ras) = hub.ras.lock().unwrap().clone() else { return };
    let Some(reg) = ras.registered() else { return };
    let mut drq = json!({
        "endpointIdentifier": reg.endpoint_id, "conferenceID": conference, "callReferenceValue": crv,
        "disengageReason": { "normalDrop": null }, "callIdentifier": { "guid": call_id }, "answeredCall": answered,
    });
    if !reg.gatekeeper_id.is_empty() {
        drq["gatekeeperIdentifier"] = Value::from(reg.gatekeeper_id);
    }
    let _ = ras.ask("disengageRequest", drq);
}

struct Pending {
    name: String,
    bytes: Vec<u8>,
    sent_at: Instant,
    tries: u32,
    reply: Option<Sender<Result<(String, Value), String>>>,
}

/// Registers with the gatekeeper in the settings and serves RAS until the server's sockets change.
pub fn start(hub: &Arc<Hub>, generation: u64) {
    let cfg = hub.cfg();
    let old = hub.ras.lock().unwrap().take();
    if let Some(old) = &old {
        old.stop.store(true, Ordering::SeqCst);
    }
    if cfg.h323_gatekeeper.trim().is_empty() || hub.h323_port.load(Ordering::Relaxed) == 0 {
        return;
    }
    let (tx, rx) = channel();
    let ras = Arc::new(Ras { tx: Mutex::new(tx), state: Mutex::new(RasState { status: "registering".into(), ..Default::default() }), stop: AtomicBool::new(false), done: AtomicBool::new(false) });
    *hub.ras.lock().unwrap() = Some(ras.clone());
    let h = hub.clone();
    std::thread::spawn(move || {
        // The registration before this one unregisters first.
        let t = Instant::now();
        while old.as_ref().is_some_and(|o| !o.done.load(Ordering::SeqCst)) && t.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(20));
        }
        run(h, ras.clone(), rx, generation);
        ras.done.store(true, Ordering::SeqCst);
    });
}

fn run(hub: Arc<Hub>, ras: Arc<Ras>, rx: Receiver<Request>, generation: u64) {
    let cfg = hub.cfg();
    let Some(gk) = resolve(&cfg.h323_gatekeeper) else {
        ras.state.lock().unwrap().status = "noAnswer".into();
        ras.state.lock().unwrap().reason = "ras.badAddress".into();
        hub.log.warn(format!("H.323 gatekeeper {}: not a reachable address", cfg.h323_gatekeeper));
        return;
    };
    let any: SocketAddr = if gk.is_ipv4() { "0.0.0.0:0".parse().unwrap() } else { "[::]:0".parse().unwrap() };
    let Ok(sock) = UdpSocket::bind(any) else { return };
    let _ = sock.set_read_timeout(Some(Duration::from_millis(100)));
    let local = crate::sip::local_ip_for(gk);
    let public = cfg.sip_address.parse().ok().filter(|a: &std::net::IpAddr| a.is_ipv4() == local.is_ipv4()).unwrap_or(local);
    let ras_addr = SocketAddr::new(public, sock.local_addr().map(|a| a.port()).unwrap_or(0));
    let signal_addr = SocketAddr::new(public, hub.h323_port.load(Ordering::Relaxed));
    let my_aliases = aliases(&cfg.h323_alias, &cfg.name);
    let mut seq: u16 = (rand::random::<u16>() % 30000) + 1;
    let mut pending: HashMap<u16, Pending> = HashMap::new();
    let mut ttl: u64 = 300;
    let mut next_rrq = Instant::now();
    let mut keep_alive = false;
    let send = |sock: &UdpSocket, name: &str, body: &Value| -> Option<Vec<u8>> {
        let bytes = schema().encode(RAS, &json!({ name: body })).map_err(|e| hub.log.warn(format!("H.323 gatekeeper: {e}"))).ok()?;
        let _ = sock.send_to(&bytes, gk);
        Some(bytes)
    };
    let mut buf = vec![0u8; 8192];
    while hub.generation.load(Ordering::SeqCst) == generation && !ras.stop.load(Ordering::SeqCst) {
        let now = Instant::now();
        // (Re-)registration.
        if now >= next_rrq && !pending.values().any(|p| p.name == "registrationRequest") {
            seq = seq % 65535 + 1;
            let state = ras.state.lock().unwrap().clone();
            let mut rrq = json!({
                "requestSeqNum": seq, "protocolIdentifier": H225_PROTOCOL, "discoveryComplete": false,
                "callSignalAddress": [h225_address(signal_addr)], "rasAddress": [h225_address(ras_addr)],
                "terminalType": endpoint(), "terminalAlias": my_aliases, "endpointVendor": vendor(),
                "timeToLive": ttl, "keepAlive": keep_alive, "willSupplyUUIEs": false, "maintainConnection": false, "multipleCalls": false,
            });
            if keep_alive {
                rrq["endpointIdentifier"] = Value::from(state.endpoint_id.clone());
                if !state.gatekeeper_id.is_empty() {
                    rrq["gatekeeperIdentifier"] = Value::from(state.gatekeeper_id.clone());
                }
            }
            if let Some(bytes) = send(&sock, "registrationRequest", &rrq) {
                pending.insert(seq, Pending { name: "registrationRequest".into(), bytes, sent_at: now, tries: 1, reply: None });
            }
            next_rrq = now + Duration::from_secs(3600);
        }
        // Requests of the calls.
        while let Ok(r) = rx.try_recv() {
            seq = seq % 65535 + 1;
            let mut body = r.body;
            body["requestSeqNum"] = Value::from(seq);
            match send(&sock, &r.name, &body) {
                Some(bytes) => {
                    pending.insert(seq, Pending { name: r.name, bytes, sent_at: now, tries: 1, reply: Some(r.reply) });
                }
                None => {
                    let _ = r.reply.send(Err("ras.encode".into()));
                }
            }
        }
        // Again after a second; three times, then no answer.
        let mut gone = Vec::new();
        for (n, p) in pending.iter_mut() {
            if now.duration_since(p.sent_at) >= Duration::from_secs(1) {
                if p.tries >= 3 {
                    gone.push(*n);
                } else {
                    let _ = sock.send_to(&p.bytes, gk);
                    p.tries += 1;
                    p.sent_at = now;
                }
            }
        }
        for n in gone {
            let p = pending.remove(&n).unwrap();
            if let Some(r) = p.reply {
                let _ = r.send(Err("ras.noAnswer".into()));
            } else {
                let mut s = ras.state.lock().unwrap();
                if s.status != "noAnswer" {
                    hub.log.warn(format!("H.323 gatekeeper {gk} does not answer"));
                }
                s.status = "noAnswer".into();
                keep_alive = false;
                next_rrq = now + Duration::from_secs(10);
            }
        }
        let (n, from) = match crate::wait::recv_from(&sock, &mut buf) {
            Ok(x) => x,
            Err(_) => continue,
        };
        if from.ip() != gk.ip() {
            continue;
        }
        let Ok(msg) = schema().decode(RAS, &buf[..n]) else { continue };
        let Some((kind, body)) = msg.as_object().and_then(|o| o.iter().next()).map(|(k, v)| (k.clone(), v.clone())) else { continue };
        let num = body["requestSeqNum"].as_u64().unwrap_or(0) as u16;
        match kind.as_str() {
            "requestInProgress" => {
                if let Some(p) = pending.get_mut(&num) {
                    p.sent_at = Instant::now() + Duration::from_millis(body["delay"].as_u64().unwrap_or(5000).min(30_000));
                }
            }
            "registrationConfirm" | "registrationReject" => {
                pending.remove(&num);
                let mut s = ras.state.lock().unwrap();
                if kind == "registrationConfirm" {
                    if s.status != "registered" {
                        hub.log.info(format!("H.323 gatekeeper {gk}: registered as {}", body["endpointIdentifier"].as_str().unwrap_or("")));
                    }
                    s.status = "registered".into();
                    s.reason.clear();
                    if let Some(e) = body["endpointIdentifier"].as_str() {
                        s.endpoint_id = e.to_string();
                    }
                    if let Some(g) = body["gatekeeperIdentifier"].as_str() {
                        s.gatekeeper_id = g.to_string();
                    }
                    ttl = body["timeToLive"].as_u64().unwrap_or(ttl).clamp(10, 86_400);
                    keep_alive = true;
                    next_rrq = Instant::now() + Duration::from_secs(ttl / 2);
                } else {
                    let why = body["rejectReason"].as_object().and_then(|o| o.keys().next().cloned()).unwrap_or_default();
                    if keep_alive && why == "fullRegistrationRequired" {
                        keep_alive = false;
                        next_rrq = Instant::now();
                    } else {
                        hub.log.warn(format!("H.323 gatekeeper {gk} refused the registration: {why}"));
                        s.status = "rejected".into();
                        s.reason = why;
                        keep_alive = false;
                        next_rrq = Instant::now() + Duration::from_secs(60);
                    }
                }
            }
            "unregistrationRequest" => {
                let _ = send(&sock, "unregistrationConfirm", &json!({ "requestSeqNum": num.max(1) }));
                hub.log.info(format!("H.323 gatekeeper {gk} unregistered this server; registering again"));
                ras.state.lock().unwrap().status = "registering".into();
                keep_alive = false;
                next_rrq = Instant::now() + Duration::from_secs(2);
            }
            "infoRequest" => {
                let s = ras.state.lock().unwrap().clone();
                let _ = send(&sock, "infoRequestResponse", &json!({
                    "requestSeqNum": num.max(1), "endpointType": endpoint(), "endpointIdentifier": s.endpoint_id,
                    "rasAddress": h225_address(ras_addr), "callSignalAddress": [h225_address(signal_addr)], "endpointAlias": my_aliases,
                }));
            }
            _ => {
                if let Some(p) = pending.remove(&num) {
                    if let Some(r) = p.reply {
                        let _ = r.send(Ok((kind, body)));
                    }
                }
            }
        }
    }
    // The server stops or its settings change: unregister.
    let s = ras.state.lock().unwrap().clone();
    if s.status == "registered" {
        seq = seq % 65535 + 1;
        let mut urq = json!({ "requestSeqNum": seq, "callSignalAddress": [h225_address(signal_addr)], "endpointAlias": my_aliases, "endpointIdentifier": s.endpoint_id });
        if !s.gatekeeper_id.is_empty() {
            urq["gatekeeperIdentifier"] = Value::from(s.gatekeeper_id);
        }
        let _ = send(&sock, "unregistrationRequest", &urq);
    }
}

/// Decodes a RAS message (the tests' gatekeeper).
pub fn decode(b: &[u8]) -> Result<Value, String> {
    schema().decode(RAS, b)
}

pub fn encode(v: &Value) -> Result<Vec<u8>, String> {
    schema().encode(RAS, v)
}

/// One of each message this side sends (the Wireshark witness reads them).
pub fn sample_messages() -> Vec<Value> {
    let signal = h225_address("10.0.0.1:1720".parse().unwrap());
    let ras = h225_address("10.0.0.1:50001".parse().unwrap());
    let my = aliases("meet, 4000", "");
    let conf = "0102030405060708090a0b0c0d0e0f10";
    let call = json!({ "guid": "a1a2a3a4a5a6a7a8a9aaabacadaeafb0" });
    vec![
        json!({ "registrationRequest": {
            "requestSeqNum": 1, "protocolIdentifier": H225_PROTOCOL, "discoveryComplete": false, "callSignalAddress": [signal], "rasAddress": [ras],
            "terminalType": endpoint(), "terminalAlias": my, "endpointVendor": vendor(),
            "timeToLive": 300, "keepAlive": false, "willSupplyUUIEs": false, "maintainConnection": false, "multipleCalls": false,
        } }),
        json!({ "admissionRequest": {
            "requestSeqNum": 2, "callType": { "pointToPoint": null }, "callModel": { "direct": null }, "endpointIdentifier": "EP1",
            "srcInfo": my, "srcCallSignalAddress": signal, "bandWidth": 7680, "callReferenceValue": 0x1234, "conferenceID": conf,
            "activeMC": false, "answerCall": true, "canMapAlias": true, "callIdentifier": call, "willSupplyUUIEs": false, "gatekeeperIdentifier": "GK",
        } }),
        json!({ "disengageRequest": {
            "requestSeqNum": 3, "endpointIdentifier": "EP1", "conferenceID": conf, "callReferenceValue": 0x1234,
            "disengageReason": { "normalDrop": null }, "callIdentifier": call, "answeredCall": true, "gatekeeperIdentifier": "GK",
        } }),
        json!({ "infoRequestResponse": { "requestSeqNum": 4, "endpointType": endpoint(), "endpointIdentifier": "EP1", "rasAddress": ras, "callSignalAddress": [signal], "endpointAlias": my } }),
        json!({ "unregistrationConfirm": { "requestSeqNum": 5 } }),
        json!({ "unregistrationRequest": { "requestSeqNum": 6, "callSignalAddress": [signal], "endpointAlias": my, "endpointIdentifier": "EP1", "gatekeeperIdentifier": "GK" } }),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aliases_and_addresses() {
        assert_eq!(aliases("", "Main server"), vec![json!({ "h323-ID": "Main server" })]);
        assert_eq!(aliases("meet, 4000", "x"), vec![json!({ "h323-ID": "meet" }), json!({ "dialledDigits": "4000" })]);
        assert_eq!(resolve("127.0.0.1"), Some("127.0.0.1:1719".parse().unwrap()));
        assert_eq!(resolve("127.0.0.1:2000"), Some("127.0.0.1:2000".parse().unwrap()));
        assert_eq!(resolve("[::1]"), Some("[::1]:1719".parse().unwrap()));
        assert_eq!(resolve(""), None);
        // Every message this side sends encodes.
        let rrq = json!({ "registrationRequest": {
            "requestSeqNum": 1, "protocolIdentifier": H225_PROTOCOL, "discoveryComplete": false,
            "callSignalAddress": [h225_address("10.0.0.1:1720".parse().unwrap())], "rasAddress": [h225_address("10.0.0.1:5000".parse().unwrap())],
            "terminalType": endpoint(), "terminalAlias": aliases("meet,4000", ""), "endpointVendor": vendor(),
            "timeToLive": 300, "keepAlive": false, "willSupplyUUIEs": false, "maintainConnection": false, "multipleCalls": false,
        } });
        assert_eq!(decode(&encode(&rrq).unwrap()).unwrap(), rrq);
    }
}
