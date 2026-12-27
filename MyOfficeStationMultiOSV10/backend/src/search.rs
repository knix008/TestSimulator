//! What is in the network: cameras and terminals, and which of them the station knows already.
use crate::db::{self, Db};
use crate::zones::t;
use crate::{fail, params, Fail, Station};
use net::onvif::host;
use net::search::{own, Plan, Search};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;

impl Station {
    /// Begins a search, or answers the one that runs. `range` empty: the networks around, or what
    /// MYOFFICESTATION_SEARCH says.
    pub(crate) fn search_begin(&self, range: &str, who: &str) -> Result<Value, Fail> {
        let set = std::env::var("MYOFFICESTATION_SEARCH").unwrap_or_default();
        let plan = match (range, set.as_str()) { ("", "") => Plan::around(&own()), ("", r) | (r, _) => Plan::of(r).ok_or(Fail(400, "bad-range".into()))? };
        {
            let mut now = self.search.lock().unwrap_or_else(|e| e.into_inner());
            if now.running.load(Ordering::SeqCst) { if range.is_empty() { drop(now); return self.search_state() } return fail(409, "search-runs") }
            let s = Arc::new(Search::new(&plan));
            *now = s.clone();
            std::thread::spawn(move || s.run(&plan));
        }
        self.work(|c| { let s = self.search.lock().unwrap_or_else(|e| e.into_inner()).clone(); self.note(c, who, "network-searched", &s.names.join(", ")) })?;
        self.search_state()
    }
    pub(crate) fn search_state(&self) -> Result<Value, Fail> {
        let s = self.search.lock().unwrap_or_else(|e| e.into_inner()).clone();
        // Before the list: what is found last must not be missed when it says it is over.
        let running = s.running.load(Ordering::SeqCst);
        let found = s.found();
        self.work(|c| {
            let cameras = db::rows(c, "SELECT id, name, address FROM cameras", ())?;
            let mut all = vec![];
            for f in &found {
                let mut kind = f.kind;
                let known = if let Some(d) = Self::terminal_at(c, &f.host)? { if kind != "camera" { kind = "terminal" } d }
                    else if let Some(m) = cameras.iter().find(|m| { let a = t(m, "address"); a == f.address || (host(a) == f.host && !f.host.starts_with("127.")) }) { json!({ "name": m["name"], "state": "added" }) }
                    else { Value::Null };
                all.push(json!({ "host": f.host, "kind": kind, "name": f.name, "address": f.address, "ports": f.ports, "known": known }));
            }
            Ok(json!({ "running": running, "done": s.done.load(Ordering::SeqCst), "total": s.total.load(Ordering::SeqCst), "ranges": s.names, "found": all }))
        })
    }
    fn terminal_at(c: &Db, ip: &str) -> Result<Option<Value>, Fail> {
        Ok(db::row(c, "SELECT sn, name, approved FROM devices WHERE simulated = 0 AND (ip = ?1 OR new_ip = ?1)", params![ip])?
            .map(|d| json!({ "name": if t(&d, "name").is_empty() { d["sn"].clone() } else { d["name"].clone() }, "state": if d["approved"] == 1 { "added" } else { "waiting" } })))
    }
}
