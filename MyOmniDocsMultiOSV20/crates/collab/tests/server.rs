//! The session server on 127.0.0.1: the code is required, changes are ordered and reach everyone, a
//! late joiner gets the snapshot and the changes, chat and presence go round, the web build is
//! served, and stopping closes the port.
#![cfg(feature = "server")]

use collab::server::{Config, Session, StaticFiles};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tungstenite::{Message, WebSocket};

type Ws = WebSocket<TcpStream>;

fn start() -> Session {
    let files: StaticFiles = Arc::new(|path: &str| (path == "index.html").then(|| (b"<!doctype html><title>app</title>".to_vec(), "text/html".to_string())));
    Session::start(Config { bind: IpAddr::V4(Ipv4Addr::LOCALHOST), port: 0, code: "4711".into(), kind: "sheet".into(), name: "Book.xlsx".into(), snapshot: json!({ "data": "AAA" }), files: Some(files) }).unwrap()
}

fn connect(port: u16) -> Ws {
    let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let (ws, _) = tungstenite::client(format!("ws://127.0.0.1:{port}/collab"), stream).unwrap();
    ws
}

fn send(ws: &mut Ws, value: Value) {
    ws.send(Message::text(value.to_string())).unwrap();
}

/// The next message of kind `t` (others are skipped).
fn next(ws: &mut Ws, t: &str) -> Value {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if let Ok(Message::Text(text)) = ws.read() {
            let v: Value = serde_json::from_str(text.as_str()).unwrap();
            if v["t"] == t {
                return v;
            }
        }
    }
    panic!("no {t} message");
}

fn join(port: u16, name: &str) -> (Ws, Value) {
    let mut ws = connect(port);
    send(&mut ws, json!({ "t": "hello", "code": "4711", "name": name }));
    let welcome = next(&mut ws, "welcome");
    (ws, welcome)
}

#[test]
fn a_wrong_code_is_refused() {
    let session = start();
    let mut ws = connect(session.port());
    send(&mut ws, json!({ "t": "hello", "code": "0000", "name": "x" }));
    assert_eq!(next(&mut ws, "denied")["reason"], "code");
    session.stop();
}

#[test]
fn five_wrong_codes_lock_the_address_out() {
    let session = start();
    for _ in 0..5 {
        let mut ws = connect(session.port());
        send(&mut ws, json!({ "t": "hello", "code": "0000" }));
        next(&mut ws, "denied");
    }
    let mut ws = connect(session.port());
    send(&mut ws, json!({ "t": "hello", "code": "4711" }));
    assert_eq!(next(&mut ws, "denied")["reason"], "locked");
    session.stop();
}

#[test]
fn the_owner_joins_with_the_token() {
    let session = start();
    let mut ws = connect(session.port());
    send(&mut ws, json!({ "t": "hello", "token": session.owner_token(), "name": "Host" }));
    let welcome = next(&mut ws, "welcome");
    assert_eq!(welcome["you"]["owner"], true);
    assert_eq!(welcome["doc"]["kind"], "sheet");
    session.stop();
}

#[test]
fn changes_are_ordered_and_reach_everyone() {
    let session = start();
    let (mut a, wa) = join(session.port(), "Ann");
    let (mut b, _) = join(session.port(), "Bob");
    assert_eq!(next(&mut a, "peers")["peers"].as_array().unwrap().len(), 2);
    send(&mut a, json!({ "t": "op", "op": { "set": "A1" }, "ref": 1 }));
    send(&mut b, json!({ "t": "op", "op": { "set": "B1" }, "ref": 7 }));
    let a1 = next(&mut a, "op");
    let a2 = next(&mut a, "op");
    let b1 = next(&mut b, "op");
    let b2 = next(&mut b, "op");
    // Both see the same two changes in the same order, with increasing numbers.
    assert_eq!((a1["seq"].as_u64(), a2["seq"].as_u64()), (Some(1), Some(2)));
    assert_eq!(a1["op"], b1["op"]);
    assert_eq!(a2["op"], b2["op"]);
    // The sender's own change comes back with its ref.
    let own = if a1["from"] == wa["you"]["id"] { &a1 } else { &a2 };
    assert_eq!(own["ref"], 1);
    // A late joiner gets the snapshot and both changes.
    let (_c, wc) = join(session.port(), "Cy");
    assert_eq!(wc["snapshot"]["data"], "AAA");
    assert_eq!(wc["ops"].as_array().unwrap().len(), 2);
    assert_eq!(wc["peers"].as_array().unwrap().len(), 3);
    session.stop();
}

#[test]
fn chat_presence_reset_and_the_end() {
    let session = start();
    let (mut a, _) = join(session.port(), "Ann");
    let (mut b, _) = join(session.port(), "Bob");
    send(&mut a, json!({ "t": "chat", "text": "  hello there " }));
    let chat = next(&mut b, "chat");
    assert_eq!((chat["text"].as_str(), chat["name"].as_str()), (Some("hello there"), Some("Ann")));
    send(&mut a, json!({ "t": "presence", "sel": { "sheet": 0, "r": 3, "c": 2 } }));
    assert_eq!(next(&mut b, "presence")["sel"]["r"], 3);
    send(&mut b, json!({ "t": "op", "op": 1 }));
    send(&mut b, json!({ "t": "reset", "snapshot": { "data": "BBB" } }));
    assert_eq!(next(&mut a, "reset")["snapshot"]["data"], "BBB");
    let (_c, wc) = join(session.port(), "Cy");
    assert_eq!(wc["ops"].as_array().unwrap().len(), 0, "a reset folds the changes away");
    assert_eq!(wc["chat"].as_array().unwrap().len(), 1, "the chat so far");
    let port = session.port();
    session.stop();
    next(&mut a, "end");
    assert!(TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300)).is_err(), "the port is closed");
}

#[test]
fn a_disconnect_leaves_the_list() {
    let session = start();
    let (mut a, _) = join(session.port(), "Ann");
    let (b, _) = join(session.port(), "Bob");
    next(&mut a, "peers");
    drop(b);
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        let peers = next(&mut a, "peers");
        if peers["peers"].as_array().unwrap().len() == 1 {
            break;
        }
        assert!(Instant::now() < end);
    }
    session.stop();
}

#[test]
fn the_web_build_is_served_and_nothing_else() {
    let session = start();
    let get = |path: &str| {
        let mut s = TcpStream::connect(("127.0.0.1", session.port())).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    };
    assert!(get("/").starts_with("HTTP/1.1 200") && get("/").contains("<title>app</title>"));
    assert!(get("/secret.txt").starts_with("HTTP/1.1 404"));
    assert!(get("/../Cargo.toml").starts_with("HTTP/1.1 400"));
    session.stop();
}
