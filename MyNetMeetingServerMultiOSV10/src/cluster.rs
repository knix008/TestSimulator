//! Several servers as one service (settings clusterPeers, clusterSecret): every few seconds each
//! server tells the others its state (POST /api/cluster/state over TLS pinned by the peer's
//! certificate fingerprint, signed with HMAC-SHA256 of the shared secret) and learns theirs: how
//! busy it is, which meetings run there and which are scheduled there. Then
//!  - a `join` (or `lookup`) of a code another server holds is answered `redirect {url, fingerprint}`:
//!    the window connects there and joins;
//!  - a `create` goes to the least busy server (clusterBalance) the same way;
//!  - meeting codes are unique across the servers.
//!
//! Each server stays whole on its own: when a peer is gone, its meetings are simply unknown here.

use crate::config::{now_ms, Config};
use crate::hub::Hub;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// A peer is trusted this long after its last state.
const FRESH_MS: u64 = 20_000;
const EVERY: Duration = Duration::from_secs(4);

#[derive(Clone, Debug, Default)]
pub struct PeerState {
    pub id: String,
    pub name: String,
    pub url: String,
    pub fingerprint: String,
    pub people: u64,
    pub meetings: HashSet<String>,
    pub scheduled: HashSet<String>,
    pub seen: u64,
    pub error: String,
    pub version: String,
}

#[derive(Default)]
pub struct Cluster {
    pub peers: Mutex<HashMap<String, PeerState>>,
}

pub fn sign(secret: &str, ts: u64, body: &str) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    ring::hmac::sign(&key, format!("{ts}.{body}").as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn on(cfg: &Config) -> bool {
    !cfg.cluster_peers.is_empty() && !cfg.cluster_secret.is_empty()
}

/// This server's address in the cluster.
pub fn own_url(hub: &Hub, cfg: &Config) -> String {
    if !cfg.cluster_url.is_empty() {
        return cfg.cluster_url.clone();
    }
    hub.base_url()
}

/// What this server tells the others about itself.
pub fn own_state(hub: &Hub) -> Value {
    let cfg = hub.cfg();
    let st = hub.state.lock().unwrap();
    let people: usize = st.meetings.values().map(|m| m.people.len()).sum();
    json!({
        "id": cfg.cluster_id, "name": cfg.name, "url": own_url(hub, &cfg), "fingerprint": hub.fingerprint(), "version": crate::hub::VERSION,
        "people": people, "meetings": st.meetings.keys().collect::<Vec<_>>(), "scheduled": st.scheduled.iter().map(|s| &s.code).collect::<Vec<_>>(),
    })
}

fn state_of(v: &Value, error: &str) -> PeerState {
    let set = |k: &str| v.get(k).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    PeerState { id: s("id"), name: s("name"), url: s("url"), fingerprint: s("fingerprint"), version: s("version"), people: v.get("people").and_then(|x| x.as_u64()).unwrap_or(0), meetings: set("meetings"), scheduled: set("scheduled"), seen: now_ms(), error: error.into() }
}

/// POST /api/cluster/state from a peer: checked, kept, answered with this server's state.
pub fn handle(hub: &Hub, headers: &HashMap<String, String>, body: &[u8]) -> (u16, String) {
    let cfg = hub.cfg();
    if !on(&cfg) {
        return (404, json!({ "error": "cluster.off" }).to_string());
    }
    let ts: u64 = headers.get("x-cluster-ts").and_then(|v| v.parse().ok()).unwrap_or(0);
    let sig = headers.get("x-cluster-sig").cloned().unwrap_or_default();
    let text = String::from_utf8_lossy(body).to_string();
    let now = now_ms() / 1000;
    if ts + 60 < now || ts > now + 60 || !crate::config::same(&sign(&cfg.cluster_secret, ts, &text), &sig) {
        return (403, json!({ "error": "cluster.denied" }).to_string());
    }
    let Ok(v) = serde_json::from_str::<Value>(&text) else { return (400, json!({ "error": "bad" }).to_string()) };
    let peer = state_of(&v, "");
    // Only servers the settings name (by their certificate) are taken in.
    if cfg.cluster_peers.iter().any(|p| crate::config::same(&p.fingerprint.to_ascii_uppercase(), &peer.fingerprint.to_ascii_uppercase())) && peer.id != cfg.cluster_id {
        hub.cluster.peers.lock().unwrap().insert(peer.url.clone(), peer);
    }
    let answer = own_state(hub).to_string();
    let ts = now_ms() / 1000;
    (200, json!({ "ts": ts, "sig": sign(&cfg.cluster_secret, ts, &answer), "state": answer }).to_string())
}

/// Tells one peer this server's state and takes its answer.
fn exchange(cfg: &Config, peer: &crate::config::ClusterPeer, mine: &str) -> Result<PeerState, String> {
    let u = crate::outnet::parse_url(&peer.url).ok_or("cluster.badUrl")?;
    let mut s = crate::outnet::open_pinned(&u.host, u.port, &peer.fingerprint, Duration::from_secs(5)).map_err(|e| format!("cluster.connect: {e}"))?;
    let ts = now_ms() / 1000;
    let head = format!(
        "POST /api/cluster/state HTTP/1.1\r\nHost: {}:{}\r\nContent-Type: application/json\r\nX-Cluster-Ts: {ts}\r\nX-Cluster-Sig: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        u.host,
        u.port,
        sign(&cfg.cluster_secret, ts, mine),
        mine.len()
    );
    s.write_all(head.as_bytes()).and_then(|_| s.write_all(mine.as_bytes())).and_then(|_| s.flush()).map_err(|e| format!("cluster.send: {e}"))?;
    let r = crate::outnet::read_response(&mut s as &mut dyn Read, Duration::from_secs(5))?;
    if r.status != 200 {
        return Err(format!("cluster.status: {}", r.status));
    }
    let v: Value = serde_json::from_slice(&r.body).map_err(|_| "cluster.badAnswer")?;
    let state = v.get("state").and_then(|x| x.as_str()).unwrap_or("");
    let ts = v.get("ts").and_then(|x| x.as_u64()).unwrap_or(0);
    let sig = v.get("sig").and_then(|x| x.as_str()).unwrap_or("");
    if !crate::config::same(&sign(&cfg.cluster_secret, ts, state), sig) || (ts + 60) < now_ms() / 1000 {
        return Err("cluster.badSignature".into());
    }
    let mut p = state_of(&serde_json::from_str(state).map_err(|_| "cluster.badAnswer")?, "");
    p.fingerprint.clone_from(&peer.fingerprint);
    Ok(p)
}

/// The cluster's thread: every few seconds, every peer.
pub fn start(hub: Arc<Hub>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(EVERY);
        let cfg = hub.cfg();
        if !on(&cfg) || !hub.listening.load(Ordering::SeqCst) {
            hub.cluster.peers.lock().unwrap().clear();
            continue;
        }
        let mine = own_state(&hub).to_string();
        for peer in &cfg.cluster_peers {
            let result = exchange(&cfg, peer, &mine);
            let mut peers = hub.cluster.peers.lock().unwrap();
            match result {
                Ok(p) if p.id != cfg.cluster_id => {
                    peers.retain(|k, v| *k == p.url || v.fingerprint != p.fingerprint);
                    peers.insert(p.url.clone(), p);
                }
                Ok(_) => {}
                Err(e) => {
                    let entry = peers.entry(peer.url.clone()).or_insert_with(|| PeerState { url: peer.url.clone(), fingerprint: peer.fingerprint.clone(), ..Default::default() });
                    entry.error = e;
                }
            }
        }
        // Peers no longer in the settings go.
        hub.cluster.peers.lock().unwrap().retain(|_, p| cfg.cluster_peers.iter().any(|c| c.fingerprint.eq_ignore_ascii_case(&p.fingerprint)));
    });
}

impl Cluster {
    fn fresh(&self) -> Vec<PeerState> {
        let now = now_ms();
        self.peers.lock().unwrap().values().filter(|p| p.error.is_empty() && p.seen + FRESH_MS > now && !p.url.is_empty()).cloned().collect()
    }

    /// The server that holds a meeting code (running there, or scheduled there).
    pub fn holder(&self, code: &str) -> Option<PeerState> {
        let fresh = self.fresh();
        fresh.iter().find(|p| p.meetings.contains(code)).or_else(|| fresh.iter().find(|p| p.scheduled.contains(code))).cloned()
    }

    /// Whether any other server uses the code.
    pub fn taken(&self, code: &str) -> bool {
        self.peers.lock().unwrap().values().any(|p| p.meetings.contains(code) || p.scheduled.contains(code))
    }

    /// A clearly less busy server for a new meeting (two people fewer at least), if any.
    pub fn quieter(&self, people_here: u64) -> Option<PeerState> {
        self.fresh().into_iter().filter(|p| p.people + 2 <= people_here).min_by_key(|p| p.people)
    }

    pub fn view(&self) -> Value {
        let now = now_ms();
        let mut list: Vec<Value> = self
            .peers
            .lock()
            .unwrap()
            .values()
            .map(|p| json!({ "id": p.id, "name": p.name, "url": p.url, "fingerprint": p.fingerprint, "people": p.people, "meetings": p.meetings.len(), "scheduled": p.scheduled.len(), "seen": p.seen, "ok": p.error.is_empty() && p.seen + FRESH_MS > now, "error": p.error, "version": p.version }))
            .collect();
        list.sort_by(|a, b| a["url"].as_str().cmp(&b["url"].as_str()));
        Value::Array(list)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peers_tell_where_codes_are_and_who_is_quieter() {
        let c = Cluster::default();
        let mut a = state_of(&json!({ "id": "a", "url": "https://a:1", "people": 3, "meetings": ["111-1111-111"], "scheduled": ["222-2222-222"] }), "");
        a.fingerprint = "AA".into();
        let mut b = state_of(&json!({ "id": "b", "url": "https://b:1", "people": 9, "meetings": [], "scheduled": [] }), "");
        b.fingerprint = "BB".into();
        c.peers.lock().unwrap().insert(a.url.clone(), a);
        c.peers.lock().unwrap().insert(b.url.clone(), b);
        assert_eq!(c.holder("111-1111-111").unwrap().id, "a");
        assert_eq!(c.holder("222-2222-222").unwrap().id, "a", "scheduled there");
        assert!(c.holder("333-3333-333").is_none());
        assert!(c.taken("222-2222-222") && !c.taken("999-9999-999"));
        assert_eq!(c.quieter(10).unwrap().id, "a");
        assert!(c.quieter(4).is_none(), "one person fewer is not worth moving for");
        c.peers.lock().unwrap().get_mut("https://a:1").unwrap().seen = 1;
        assert!(c.holder("111-1111-111").is_none(), "a peer not heard from lately is not trusted");
    }

    #[test]
    fn signatures_need_the_secret() {
        let s = sign("k", 10, "{}");
        assert_eq!(s, sign("k", 10, "{}"));
        assert_ne!(s, sign("other", 10, "{}"));
        assert_ne!(s, sign("k", 11, "{}"));
    }
}
