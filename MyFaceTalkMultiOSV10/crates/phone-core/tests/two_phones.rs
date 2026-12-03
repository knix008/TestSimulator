//! Two cores on this computer call each other through their real ports; each test drives them through
//! the same WebSocket the page uses.

use futures_util::{SinkExt, StreamExt};
use phone_core::{Config, Core, NoHooks};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::Duration;
use tokio_tungstenite::tungstenite::Message;

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

struct Phone {
    core: Core,
    ws: Ws,
    next: u64,
    events: VecDeque<Value>,
    port: u16,
    _dir: tempfile::TempDir,
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("0.0.0.0:0").unwrap().local_addr().unwrap().port()
}

impl Phone {
    async fn start() -> Phone {
        let dir = tempfile::tempdir().unwrap();
        let port = free_port();
        let core = Core::start(
            Config {
                data_dir: dir.path().to_path_buf(),
                ui_bind: "127.0.0.1:0".parse().unwrap(),
                static_dir: None,
                allowed_origins: vec![],
                peer_port: Some(port),
                mode: "test".into(),
            },
            Arc::new(NoHooks),
        )
        .await
        .unwrap();
        let url = format!("ws://{}/ws?t={}", core.ui_addr(), core.token());
        let (ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let mut phone = Phone { core, ws, next: 0, events: VecDeque::new(), port, _dir: dir };
        let hello = phone.op("hello", json!({})).await.unwrap();
        assert_eq!(hello["listen"]["ok"], true, "{hello}");
        phone
    }

    async fn op(&mut self, op: &str, mut args: Value) -> Result<Value, String> {
        self.next += 1;
        let id = self.next;
        args["rq"] = json!(id);
        args["op"] = json!(op);
        self.ws.send(Message::text(args.to_string())).await.unwrap();
        loop {
            let value = self.read().await;
            if value["re"] == json!(id) {
                return if value["ok"] == true { Ok(value["data"].clone()) } else { Err(value["error"].as_str().unwrap_or("").to_string()) };
            }
            if value.get("ev").is_some() {
                self.events.push_back(value);
            }
        }
    }

    async fn read(&mut self) -> Value {
        let frame = tokio::time::timeout(Duration::from_secs(20), self.ws.next()).await.expect("no message in 20 s").unwrap().unwrap();
        serde_json::from_str(frame.to_text().unwrap()).unwrap()
    }

    /// Waits for an event that matches, dropping the ones before it.
    async fn event(&mut self, what: impl Fn(&Value) -> bool) -> Value {
        loop {
            while let Some(e) = self.events.pop_front() {
                if what(&e) {
                    return e;
                }
            }
            let value = self.read().await;
            if value.get("ev").is_some() {
                self.events.push_back(value);
            }
        }
    }

    async fn call_state(&mut self, state: &str) -> Value {
        let state = state.to_string();
        self.event(move |e| e["ev"] == "call" && e["call"]["state"] == state.as_str()).await["call"].clone()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn answered_video_call_with_media_setup_and_hang_up() {
    let mut a = Phone::start().await;
    let mut b = Phone::start().await;
    a.op("profile.save", json!({ "profile": { "name": "Alice", "department": "R&D" } })).await.unwrap();
    b.op("contact.save", json!({ "contact": { "host": "127.0.0.1", "port": a.port, "name": "Alice (my contact)" } })).await.unwrap();

    let call = a.op("call.start", json!({ "host": "127.0.0.1", "port": b.port, "video": true })).await.unwrap();
    assert_eq!(call["state"], "calling");
    let incoming = b.call_state("incoming").await;
    assert_eq!(incoming["name"], "Alice (my contact)");
    assert_eq!(incoming["peer"]["name"], "Alice");
    assert_eq!(incoming["peer"]["department"], "R&D");
    assert_eq!(incoming["peerVideo"], true);
    assert_eq!(incoming["port"], a.port);
    assert!(incoming["contactId"].is_string());
    a.event(|e| e["ev"] == "call" && e["call"]["ringing"] == true).await;

    let id = incoming["id"].as_str().unwrap().to_string();
    assert_eq!(id, call["id"].as_str().unwrap());
    b.op("call.accept", json!({ "id": id, "video": false })).await.unwrap();
    let connecting = a.call_state("connecting").await;
    assert_eq!(connecting["peerVideo"], false);

    // SETUP carries the SDP offer; the callee's page answers it.
    let (answer, _) = tokio::join!(a.op("call.setup", json!({ "id": id, "sdp": "v=0 offer" })), async {
        let setup = b.event(|e| e["ev"] == "setup").await;
        assert_eq!(setup["sdp"], "v=0 offer");
        b.op("call.answer", json!({ "id": id, "sdp": "v=0 answer" })).await.unwrap();
    });
    assert_eq!(answer.unwrap()["sdp"], "v=0 answer");
    a.call_state("active").await;
    b.call_state("active").await;

    a.op("call.param", json!({ "id": id, "params": { "mic": false } })).await.unwrap();
    let param = b.event(|e| e["ev"] == "param").await;
    assert_eq!(param["params"]["mic"], false);

    b.op("call.hangup", json!({ "id": id })).await.unwrap();
    assert_eq!(a.call_state("ended").await["reason"], "remote-hangup");
    assert_eq!(b.call_state("ended").await["reason"], "hangup");
    let history = a.event(|e| e["ev"] == "history").await;
    assert_eq!(history["entry"]["result"], "answered");
    assert_eq!(history["entry"]["dir"], "out");
    let thread = b.op("messages.get", json!({ "key": format!("127.0.0.1:{}", a.port) })).await.unwrap();
    assert_eq!(thread[0]["kind"], "call");
    assert!(a.core.call().is_null() && b.core.call().is_null());
}

#[tokio::test(flavor = "multi_thread")]
async fn messages_presence_and_profile_card() {
    let mut a = Phone::start().await;
    let mut b = Phone::start().await;
    b.op("profile.save", json!({ "profile": { "name": "Bob", "phone": "010-1234-5678", "position": "Manager" } })).await.unwrap();

    let sent = a.op("message.send", json!({ "host": "127.0.0.1", "port": b.port, "text": "안녕하세요" })).await.unwrap();
    assert_eq!(sent["ok"], true);
    let got = b.event(|e| e["ev"] == "message" && e["entry"]["from"] == "peer").await;
    assert_eq!(got["entry"]["text"], "안녕하세요");
    assert_eq!(got["key"], format!("127.0.0.1:{}", a.port));
    assert_eq!(got["unread"], 1);
    b.op("messages.read", json!({ "key": got["key"] })).await.unwrap();
    let hello = b.op("hello", json!({})).await.unwrap();
    assert_eq!(hello["threads"][got["key"].as_str().unwrap()]["unread"], 0);

    let nobody = free_port();
    let presence = a
        .op("presence", json!({ "targets": [{ "host": "127.0.0.1", "port": b.port }, { "host": "127.0.0.1", "port": nobody }] }))
        .await
        .unwrap();
    assert_eq!(presence[format!("127.0.0.1:{}", b.port)], true);
    assert_eq!(presence[format!("127.0.0.1:{nobody}")], false);

    let card = a.op("describe", json!({ "host": "127.0.0.1", "port": b.port })).await.unwrap();
    assert_eq!(card["name"], "Bob");
    assert_eq!(card["phone"], "010-1234-5678");

    let failed = a.op("message.send", json!({ "host": "127.0.0.1", "port": nobody, "text": "hi" })).await.unwrap();
    assert_eq!(failed["ok"], false);
}

#[tokio::test(flavor = "multi_thread")]
async fn declined_busy_cancelled_and_unreachable_calls() {
    let mut a = Phone::start().await;
    let mut b = Phone::start().await;
    let target = json!({ "host": "127.0.0.1", "port": b.port, "video": false });

    // Declined.
    a.op("call.start", target.clone()).await.unwrap();
    let incoming = b.call_state("incoming").await;
    assert!(incoming["name"] == "" && incoming["contactId"].is_null(), "unknown caller shows only the address");
    b.op("call.reject", json!({ "id": incoming["id"] })).await.unwrap();
    assert_eq!(a.call_state("ended").await["reason"], "rejected");
    assert_eq!(b.event(|e| e["ev"] == "history").await["entry"]["result"], "declined");

    // Do not disturb answers "busy".
    b.op("settings.save", json!({ "settings": { "dnd": true } })).await.unwrap();
    a.op("call.start", target.clone()).await.unwrap();
    assert_eq!(a.call_state("ended").await["reason"], "busy");
    assert_eq!(b.event(|e| e["ev"] == "history").await["entry"]["result"], "dnd");
    b.op("settings.save", json!({ "settings": { "dnd": false } })).await.unwrap();

    // Caller gives up before an answer: the callee sees a missed call.
    let call = a.op("call.start", target.clone()).await.unwrap();
    b.call_state("incoming").await;
    a.event(|e| e["ev"] == "call" && e["call"]["ringing"] == true).await;
    a.op("call.hangup", json!({ "id": call["id"] })).await.unwrap();
    assert_eq!(a.call_state("ended").await["reason"], "cancelled");
    b.call_state("ended").await;
    let missed = b.event(|e| e["ev"] == "history").await;
    assert_eq!(missed["entry"]["result"], "missed");
    let unread = b.event(|e| e["ev"] == "message" && e["entry"]["kind"] == "call").await;
    assert_eq!(unread["unread"], 1);

    // A second call while one is ringing gets "busy" from the core itself.
    a.op("call.start", target.clone()).await.unwrap();
    assert_eq!(a.op("call.start", target.clone()).await.unwrap_err(), "busy");
    let id = b.call_state("incoming").await["id"].clone();
    b.op("call.hangup", json!({ "id": id })).await.unwrap();
    a.call_state("ended").await;

    // Nobody listens there.
    a.op("call.start", json!({ "host": "127.0.0.1", "port": free_port() })).await.unwrap();
    assert_eq!(a.call_state("ended").await["reason"], "unreachable");

    // Outside the internal network while "internal network only" is on.
    a.op("call.start", json!({ "host": "8.8.8.8", "port": 47554 })).await.unwrap();
    assert_eq!(a.call_state("ended").await["reason"], "blocked");
}

#[tokio::test(flavor = "multi_thread")]
async fn unanswered_call_becomes_missed_after_the_ring_time() {
    let mut a = Phone::start().await;
    let mut b = Phone::start().await;
    b.op("settings.save", json!({ "settings": { "ringSeconds": 10 } })).await.unwrap();
    let started = std::time::Instant::now();
    a.op("call.start", json!({ "host": "127.0.0.1", "port": b.port, "video": false })).await.unwrap();
    b.call_state("incoming").await;
    assert_eq!(b.call_state("ended").await["reason"], "missed");
    let waited = started.elapsed().as_secs_f64();
    assert!((9.5..14.0).contains(&waited), "rang for {waited:.1} s");
    assert_eq!(b.event(|e| e["ev"] == "history").await["entry"]["result"], "missed");
    assert_eq!(a.call_state("ended").await["reason"], "noanswer");
}

#[tokio::test(flavor = "multi_thread")]
async fn every_start_takes_calls_even_if_do_not_disturb_was_left_on() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("phone.json"), r#"{"settings":{"dnd":true,"ringtone":false}}"#).unwrap();
    let core = Core::start(
        Config { data_dir: dir.path().to_path_buf(), ui_bind: "127.0.0.1:0".parse().unwrap(), static_dir: None, allowed_origins: vec![], peer_port: Some(free_port()), mode: "test".into() },
        Arc::new(NoHooks),
    )
    .await
    .unwrap();
    assert_eq!(core.settings()["dnd"], false);
    assert_eq!(core.settings()["ringtone"], false, "other settings are kept");
    let saved: Value = serde_json::from_slice(&std::fs::read(dir.path().join("phone.json")).unwrap()).unwrap();
    assert_eq!(saved["settings"]["dnd"], false);
}

#[tokio::test(flavor = "multi_thread")]
async fn ui_port_refuses_other_pages_and_missing_token() {
    let a = Phone::start().await;
    let addr = a.core.ui_addr();
    let no_token = tokio_tungstenite::connect_async(format!("ws://{addr}/ws")).await;
    assert!(no_token.is_err());
    let mut request = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(format!("ws://{addr}/ws?t={}", a.core.token())).unwrap();
    request.headers_mut().insert("Origin", "https://evil.example".parse().unwrap());
    assert!(tokio_tungstenite::connect_async(request).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn peer_port_answers_raw_mip_requests() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let b = Phone::start().await;
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", b.port)).await.unwrap();
    stream.write_all(b"OPTIONS * MIP/1.0\r\nCSeq: 5\r\n\r\nTEARDOWN * MIP/1.0\r\nCSeq: 6\r\n\r\nPLAY * MIP/1.0\r\nCSeq: 7\r\n\r\n").await.unwrap();
    let mut text = String::new();
    let mut buf = [0u8; 4096];
    while !text.contains("CSeq: 7") {
        let n = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.unwrap().unwrap();
        assert!(n > 0);
        text.push_str(&String::from_utf8_lossy(&buf[..n]));
    }
    assert!(text.starts_with("MIP/1.0 200 OK\r\n"), "{text}");
    assert!(text.contains("Public: OPTIONS"));
    assert!(text.contains("MIP/1.0 454 Session Not Found\r\n"));
    assert!(text.contains("MIP/1.0 405 Method Not Allowed\r\n"));
    stream.write_all(b"GET / HTTP/1.1\r\n\r\n").await.unwrap();
    let n = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.unwrap().unwrap();
    assert!(String::from_utf8_lossy(&buf[..n]).starts_with("MIP/1.0 400"));
}

/// A plain HTTP GET on the UI port; returns the status line and the body.
async fn http_get(addr: std::net::SocketAddr, path: &str, range: Option<&str>) -> (String, Vec<u8>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let range = range.map(|r| format!("Range: {r}\r\n")).unwrap_or_default();
    stream.write_all(format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\n{range}\r\n").as_bytes()).await.unwrap();
    let mut out = Vec::new();
    stream.read_to_end(&mut out).await.unwrap();
    let split = out.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&out[..split]).to_string();
    (head.lines().next().unwrap_or("").to_string(), out[split + 4..].to_vec())
}

#[tokio::test(flavor = "multi_thread")]
async fn recorded_call_is_saved_played_back_and_removed_with_its_history_entry() {
    let mut a = Phone::start().await;
    let mut b = Phone::start().await;
    assert_eq!(a.op("settings.save", json!({ "settings": {} })).await.unwrap()["autoRecord"], false, "auto recording is off by default");
    assert_eq!(a.op("rec.start", json!({ "call": "nothing" })).await.unwrap_err(), "no-call");

    let call = a.op("call.start", json!({ "host": "127.0.0.1", "port": b.port, "video": true })).await.unwrap();
    let id = call["id"].as_str().unwrap().to_string();
    b.call_state("incoming").await;
    b.op("call.accept", json!({ "id": id, "video": true })).await.unwrap();
    a.call_state("connecting").await;
    let (answer, _) = tokio::join!(a.op("call.setup", json!({ "id": id, "sdp": "v=0 offer" })), async {
        b.event(|e| e["ev"] == "setup").await;
        b.op("call.answer", json!({ "id": id, "sdp": "v=0 answer" })).await.unwrap();
    });
    answer.unwrap();
    a.call_state("active").await;

    // The page records: start, pieces as binary messages, stop after the call.
    let rec = a.op("rec.start", json!({ "call": id, "video": true })).await.unwrap();
    let rid = rec["id"].as_str().unwrap().to_string();
    assert_eq!(a.op("rec.start", json!({ "call": id })).await.unwrap_err(), "already-recording");
    for piece in [&b"hello "[..], &b"world"[..]] {
        let mut data = rid.as_bytes().to_vec();
        data.extend_from_slice(piece);
        a.ws.send(Message::binary(data)).await.unwrap();
    }
    // Stopped while the call goes on: kept, although the call's history entry only comes when it ends.
    let saved = a.op("rec.stop", json!({ "id": rid, "duration": 3 })).await.unwrap();
    let listed = a.event(|e| e["ev"] == "recordings").await;
    assert_eq!(listed["recordings"][0]["id"], rid.as_str(), "the page hears of it");
    assert_eq!(a.op("hello", json!({})).await.unwrap()["recordings"][0]["id"], rid.as_str(), "kept during the call");
    b.op("call.hangup", json!({ "id": id })).await.unwrap();
    a.call_state("ended").await;
    let entry = a.event(|e| e["ev"] == "history").await["entry"].clone();
    assert_eq!(entry["call"], id.as_str(), "the history entry names its call");
    assert_eq!(saved["size"], 11);
    assert_eq!(saved["duration"], 3);
    assert_eq!(saved["call"], id.as_str());
    assert_eq!(saved["port"], b.port);
    let file = a._dir.path().join("recordings").join(format!("{rid}.webm"));
    assert_eq!(std::fs::read(&file).unwrap(), b"hello world");
    assert_eq!(a.op("hello", json!({})).await.unwrap()["recordings"][0]["id"], rid.as_str(), "kept for the next start");

    // Played back over the UI port with the token; byte ranges let the player seek.
    let addr = a.core.ui_addr();
    let token = a.core.token();
    let (status, body) = http_get(addr, &format!("/rec/{rid}.webm?t={token}"), None).await;
    assert!(status.contains("200"), "{status}");
    assert_eq!(body, b"hello world");
    let (status, body) = http_get(addr, &format!("/rec/{rid}.webm?t={token}"), Some("bytes=6-")).await;
    assert!(status.contains("206"), "{status}");
    assert_eq!(body, b"world");
    assert!(http_get(addr, &format!("/rec/{rid}.webm"), None).await.0.contains("403"), "no token, no file");
    assert!(http_get(addr, &format!("/rec/{}.webm?t={token}", "0".repeat(32)), None).await.0.contains("404"));

    // Deleting the call's history entry deletes its recording too.
    a.op("history.delete", json!({ "id": entry["id"] })).await.unwrap();
    let after = a.event(|e| e["ev"] == "recordings").await;
    assert_eq!(after["recordings"].as_array().unwrap().len(), 0);
    assert!(!file.exists(), "recording file removed");
}
