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
