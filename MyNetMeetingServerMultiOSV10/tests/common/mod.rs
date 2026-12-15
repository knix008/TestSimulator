//! What the feature tests share: a server on free ports, a WebSocket client and plain HTTP.
#![allow(dead_code)]

use mymeet_server::{start, Options};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};

pub fn rand_u32() -> u32 {
    // Not the clock: two tests starting in the same tick would share a data folder, and the first
    // to end would delete it under the other.
    rand::random()
}

pub fn temp_dir(tag: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("mymeet-{tag}-{}-{}", std::process::id(), rand_u32()))
}

/// A server on a free port with its settings in memory (the data folder is a new temporary one).
pub fn server() -> (u16, std::path::PathBuf, mymeet_server::Running) {
    let dir = temp_dir("feat");
    let running = start(Options { data_dir: dir.clone(), web_root: None, port: Some(0), quiet: true, ephemeral: true, sip_port: Some(0), h323_port: Some(0), ai_url: None, listen: true }).expect("server starts");
    (running.port, dir, running)
}

pub struct Ws {
    pub s: TcpStream,
    pub buf: Vec<u8>,
    /// Messages read while looking for another kind (kept for `expect`).
    pub seen: Vec<Value>,
}

impl Ws {
    pub fn open(port: u16) -> Ws {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(b"GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").unwrap();
        s.set_read_timeout(Some(Duration::from_millis(20))).unwrap();
        let mut ws = Ws { s, buf: Vec::new(), seen: Vec::new() };
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            ws.fill();
            if let Some(p) = ws.buf.windows(4).position(|w| w == b"\r\n\r\n") {
                ws.buf.drain(..p + 4);
                return ws;
            }
            assert!(Instant::now() < end, "no handshake");
        }
    }

    pub fn fill(&mut self) {
        let mut chunk = [0u8; 65536];
        // (Not a plain timed read: Windows may end one with error 997 and the bytes lost.)
        if let Ok(n) = mymeet_server::wait::read(&self.s, &mut chunk) {
            self.buf.extend_from_slice(&chunk[..n]);
        }
    }

    pub fn send(&mut self, v: Value) {
        let data = v.to_string().into_bytes();
        let key = [1u8, 2, 3, 4];
        let mut f = vec![0x81];
        if data.len() < 126 {
            f.push(0x80 | data.len() as u8);
        } else if data.len() < 65536 {
            f.push(0x80 | 126);
            f.extend_from_slice(&(data.len() as u16).to_be_bytes());
        } else {
            f.push(0x80 | 127);
            f.extend_from_slice(&(data.len() as u64).to_be_bytes());
        }
        f.extend_from_slice(&key);
        f.extend(data.iter().enumerate().map(|(i, b)| b ^ key[i % 4]));
        self.s.write_all(&f).unwrap();
    }

    /// Every whole message read so far.
    pub fn drain(&mut self) -> Vec<Value> {
        self.fill();
        let mut out = std::mem::take(&mut self.seen);
        while self.buf.len() >= 2 {
            let mut len = (self.buf[1] & 0x7f) as usize;
            let mut at = 2;
            if len == 126 {
                if self.buf.len() < 4 {
                    break;
                }
                len = u16::from_be_bytes([self.buf[2], self.buf[3]]) as usize;
                at = 4;
            } else if len == 127 {
                if self.buf.len() < 10 {
                    break;
                }
                len = u64::from_be_bytes(self.buf[2..10].try_into().unwrap()) as usize;
                at = 10;
            }
            if self.buf.len() < at + len {
                break;
            }
            let op = self.buf[0] & 0x0f;
            let data: Vec<u8> = self.buf.drain(..at + len).skip(at).collect();
            if op == 1 {
                out.push(serde_json::from_slice(&data).unwrap());
            }
        }
        out
    }

    /// The next message of type `t` (others are kept for later), within `secs` seconds.
    pub fn expect_within(&mut self, t: &str, secs: u64) -> Value {
        let end = Instant::now() + Duration::from_secs(secs);
        loop {
            let mut all = self.drain();
            if let Some(i) = all.iter().position(|v| v["t"] == t) {
                let v = all.remove(i);
                self.seen = all;
                return v;
            }
            self.seen = all;
            assert!(Instant::now() < end, "no {t} message (saw {:?})", self.seen.iter().map(|v| v["t"].clone()).collect::<Vec<_>>());
        }
    }

    pub fn expect(&mut self, t: &str) -> Value {
        self.expect_within(t, 5)
    }

    /// The next message for which `want` holds, within 5 s.
    pub fn expect_where(&mut self, want: impl Fn(&Value) -> bool) -> Value {
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            let mut all = self.drain();
            if let Some(i) = all.iter().position(&want) {
                let v = all.remove(i);
                self.seen = all;
                return v;
            }
            self.seen = all;
            assert!(Instant::now() < end, "no such message");
        }
    }

    /// hello, then the welcome.
    pub fn hello(port: u16, name: &str) -> (Ws, Value) {
        let mut ws = Ws::open(port);
        ws.send(serde_json::json!({ "t": "hello", "name": name }));
        let w = ws.expect("welcome");
        (ws, w)
    }
}

/// One HTTP request on a new connection: the head and the body.
pub fn http(port: u16, method: &str, path: &str, headers: &str, body: &[u8]) -> (u16, String, Vec<u8>) {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let req = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n", body.len());
    s.write_all(req.as_bytes()).unwrap();
    s.write_all(body).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let mut out = Vec::new();
    let mut chunk = [0u8; 65536];
    loop {
        let n = s.read(&mut chunk).unwrap_or(0);
        if n == 0 {
            break;
        }
        out.extend_from_slice(&chunk[..n]);
        if let Some(p) = out.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&out[..p]).to_string();
            let len: usize = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
            if out.len() >= p + 4 + len {
                let status = head.split_whitespace().nth(1).and_then(|x| x.parse().ok()).unwrap_or(0);
                return (status, head, out[p + 4..p + 4 + len].to_vec());
            }
        }
    }
    panic!("no answer to {method} {path}");
}

pub fn json_of(body: &[u8]) -> Value {
    serde_json::from_slice(body).unwrap_or(Value::Null)
}
