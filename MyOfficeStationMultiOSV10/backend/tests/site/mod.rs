//! A server for a test, with its own folder and ports.
#![allow(dead_code)]
use net::http::{Request, Response};
use serde_json::{json, Value};
use station::{Fail, Station};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub struct Site { pub s: Arc<Station>, pub token: String, pub port: u16, pub _d: tempfile::TempDir }
impl Site {
    pub fn new() -> Site {
        let d = tempfile::tempdir().unwrap();
        let s = Station::open(d.path(), vec![]).unwrap();
        let port = s.listen("127.0.0.1", 0).unwrap();
        let v = s.api("POST", "login", &HashMap::new(), &json!({ "name": "Admin", "password": "admin" }), "").unwrap();
        Site { s, token: v["token"].as_str().unwrap().into(), port, _d: d }
    }
    pub fn call(&self, m: &str, p: &str, b: Value) -> Result<Value, Fail> {
        let (p, q) = p.split_once('?').unwrap_or((p, ""));
        self.s.api(m, p, &net::http::query(q), &b, &self.token)
    }
    pub fn get(&self, p: &str) -> Value { self.call("GET", p, Value::Null).unwrap() }
    pub fn post(&self, p: &str, b: Value) -> Value { self.call("POST", p, b).unwrap() }
    /// A terminal's request; status and body.
    pub fn terminal(&self, m: &str, what: &str, body: &str) -> (u16, String) {
        let mut c = std::net::TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        write!(c, "{m} /iclock/{what} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut t = String::new();
        c.read_to_string(&mut t).unwrap();
        let (h, b) = t.split_once("\r\n\r\n").unwrap();
        (h.split(' ').nth(1).unwrap().parse().unwrap(), b.into())
    }
}
pub fn until(what: &str, f: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    while !f() { assert!(Instant::now() < end, "waited in vain: {what}"); std::thread::sleep(Duration::from_millis(60)) }
}
pub type Seen = Arc<Mutex<Vec<(String, String, String)>>>;
pub fn other_system(answer: impl Fn(&Request) -> Response + Send + Sync + 'static) -> (net::http::Listener, Seen) {
    let seen: Seen = Arc::default();
    let s = seen.clone();
    let l = net::http::start("127.0.0.1", 0, Arc::new(move |r| {
        s.lock().unwrap().push((format!("{} {}", r.method, r.path), r.q("q").to_string(), format!("{}|{}", r.header("authorization"), String::from_utf8_lossy(&r.body))));
        answer(&r)
    })).unwrap();
    (l, seen)
}

/// A terminal with some doors, a group for all of them, and people 1, 2, 3 in it.
pub struct House { pub s: Site, pub sn: String, pub doors: Vec<i64>, pub group: i64, pub people: Vec<i64> }
impl House {
    pub fn new(n: usize) -> House { House::with(n, false) }
    pub fn with(n: usize, osdp: bool) -> House {
        let s = Site::new();
        let sn = s.post("devices/virtual", json!({ "name": "V", "doors": n, "osdp": osdp }))["sn"].as_str().unwrap().to_string();
        let doors: Vec<i64> = s.get("doors").as_array().unwrap().iter().map(|d| d["id"].as_i64().unwrap()).collect();
        let group = s.post("groups", json!({ "name": "G", "doors": doors.iter().map(|d| json!({ "door": d, "schedule": 1 })).collect::<Vec<_>>() }))["id"].as_i64().unwrap();
        let people = (1..=3).map(|i| s.post("people", json!({ "pin": i.to_string(), "name": format!("P{i}"), "card": (7_000 + i).to_string(), "groups": [group] }))["id"].as_i64().unwrap()).collect();
        let h = House { s, sn, doors, group, people };
        h.settled();
        h
    }
    pub fn settled(&self) { until("the terminal", || self.s.get("devices").as_array().unwrap().iter().all(|d| d["waiting"] == 0 && d["online"] == true)) }
    pub fn tap(&self, pin: i64, door: usize) -> i64 { self.at(pin, door, 0) }
    pub fn at(&self, pin: i64, door: usize, floor: i64) -> i64 { self.s.post("tap", json!({ "sn": self.sn, "pin": pin.to_string(), "door": door, "floor": floor }))["event"].as_i64().unwrap() }
    pub fn zone(&self, kind: &str, config: Value) -> i64 { let id = self.s.post("zones", json!({ "name": kind, "kind": kind, "config": config }))["id"].as_i64().unwrap(); self.settled(); id }
    pub fn see(&self, id: i64) -> Value { self.s.get("zones").as_array().unwrap().iter().find(|z| z["id"] == id).unwrap().clone() }
    pub fn happen(&self, what: &str, door: usize) { self.s.post(&format!("devices/{}/happen", self.sn), json!({ "what": what, "door": door })); }
    pub fn last(&self) -> Value { self.s.get("events")["rows"][0].clone() }
    /// Doors fall shut after three seconds.
    pub fn shut(&self) { until("the doors to close", || self.s.get("doors").as_array().unwrap().iter().all(|d| d["sensor"] == 1)) }
}
pub fn why(r: Result<Value, Fail>) -> String { r.unwrap_err().1 }
