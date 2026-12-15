//! Webhooks: the server posts what happens (a meeting started or ended, someone joined, a recording
//! is ready, …) as JSON to the addresses in the settings. Each delivery is signed so the receiver
//! knows it came from this server:
//!   X-MyMeet-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<body>")>
//!   X-MyMeet-Timestamp: <unix seconds>   X-MyMeet-Event: <event>   X-MyMeet-Delivery: <id>
//! A delivery that fails (no answer, not 2xx) is tried again after 5 and 30 seconds.

use crate::config::{now_ms, Webhook};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::Duration;

pub fn sign(secret: &str, timestamp: u64, body: &str) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let tag = ring::hmac::sign(&key, format!("{timestamp}.{body}").as_bytes());
    format!("sha256={}", tag.as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// Whether a hook wants an event.
pub fn wants(hook: &Webhook, event: &str) -> bool {
    hook.on && hook.events.iter().any(|e| e == "*" || e == event)
}

/// The last deliveries (the admin console's list).
#[derive(Default)]
pub struct Deliveries {
    pub list: Mutex<VecDeque<Value>>,
}

impl Deliveries {
    pub fn add(&self, v: Value) {
        let mut l = self.list.lock().unwrap();
        l.push_back(v);
        while l.len() > 200 {
            l.pop_front();
        }
    }

    pub fn recent(&self) -> Vec<Value> {
        self.list.lock().unwrap().iter().rev().cloned().collect()
    }
}

/// Posts one event to one hook (on the calling thread, with its retries); the delivery's record.
pub fn deliver(hook: &Webhook, server: &str, event: &str, data: &Value, retries: &[u64]) -> Value {
    let id = crate::config::new_salt()[..16].to_string();
    let at = now_ms();
    let body = json!({ "id": id, "event": event, "at": at, "server": server, "data": data }).to_string();
    let mut tries = 0;
    let mut last = String::new();
    let mut status = 0;
    for wait in std::iter::once(&0).chain(retries.iter()) {
        if *wait > 0 {
            std::thread::sleep(Duration::from_secs(*wait));
        }
        tries += 1;
        let ts = now_ms() / 1000;
        let headers = format!(
            "X-MyMeet-Event: {event}\r\nX-MyMeet-Delivery: {id}\r\nX-MyMeet-Timestamp: {ts}\r\nX-MyMeet-Signature: {}\r\n",
            sign(&hook.secret, ts, &body)
        );
        match crate::outnet::request_with("POST", &hook.url, &headers, "application/json", body.as_bytes(), Duration::from_secs(10)) {
            Ok(r) if (200..300).contains(&r.status) => {
                return json!({ "id": id, "hook": hook.id, "url": hook.url, "event": event, "at": at, "ok": true, "status": r.status, "tries": tries });
            }
            Ok(r) => {
                status = r.status;
                last = format!("HTTP {}", r.status);
            }
            Err(e) => last = e,
        }
    }
    json!({ "id": id, "hook": hook.id, "url": hook.url, "event": event, "at": at, "ok": false, "status": status, "error": last, "tries": tries })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn a_signed_delivery_and_a_retry() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let got = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
        let g = got.clone();
        std::thread::spawn(move || {
            for (n, s) in l.incoming().flatten().enumerate() {
                let mut s = s;
                s.set_read_timeout(Some(Duration::from_secs(2))).ok();
                let mut buf = vec![0u8; 65536];
                let mut all = Vec::new();
                while let Ok(k) = s.read(&mut buf) {
                    if k == 0 {
                        break;
                    }
                    all.extend_from_slice(&buf[..k]);
                    let text = String::from_utf8_lossy(&all).to_string();
                    if let Some(p) = text.find("\r\n\r\n") {
                        let len: usize = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
                        if all.len() >= p + 4 + len {
                            break;
                        }
                    }
                }
                g.lock().unwrap().push(String::from_utf8_lossy(&all).to_string());
                // The first try fails, the second is taken.
                let answer: &[u8] = if n == 0 { b"HTTP/1.1 500 Oops\r\nContent-Length: 0\r\n\r\n" } else { b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n" };
                let _ = s.write_all(answer);
            }
        });
        let hook = Webhook { id: "h1".into(), url: format!("http://127.0.0.1:{port}/hook"), events: vec!["*".into()], secret: "whsec_test".into(), on: true };
        assert!(wants(&hook, "meeting.started"));
        let r = deliver(&hook, "Srv", "meeting.started", &json!({ "code": "123-4567-890" }), &[1]);
        assert_eq!((r["ok"].as_bool(), r["tries"].as_u64()), (Some(true), Some(2)), "{r}");
        let req = got.lock().unwrap()[1].clone();
        let (head, body) = req.split_once("\r\n\r\n").unwrap();
        let ts: u64 = head.lines().find_map(|l| l.strip_prefix("X-MyMeet-Timestamp: ")).unwrap().parse().unwrap();
        let sig = head.lines().find_map(|l| l.strip_prefix("X-MyMeet-Signature: ")).unwrap();
        assert_eq!(sig, sign("whsec_test", ts, body), "the receiver can check the signature");
        assert!(body.contains("\"event\":\"meeting.started\"") && body.contains("123-4567-890"));
        let off = Webhook { on: false, ..hook.clone() };
        assert!(!wants(&off, "meeting.started"));
        let some = Webhook { events: vec!["recording.completed".into()], ..hook };
        assert!(!wants(&some, "meeting.started") && wants(&some, "recording.completed"));
    }
}
