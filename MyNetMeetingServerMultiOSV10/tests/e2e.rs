//! The server over real sockets: WebSocket meetings, chat files over HTTP, STUN over UDP, the admin API.

use mymeet_server::{start, Options};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpStream, UdpSocket};
use std::time::{Duration, Instant};

fn server() -> (u16, std::path::PathBuf, mymeet_server::Running) {
    let dir = std::env::temp_dir().join(format!("mymeet-e2e-{}-{}", std::process::id(), rand_u32()));
    let running = start(Options { data_dir: dir.clone(), web_root: None, port: Some(0), quiet: true, ephemeral: true, sip_port: Some(0), h323_port: Some(0), ai_url: None, listen: true }).expect("server starts");
    (running.port, dir, running)
}

fn rand_u32() -> u32 {
    // Not the clock: two tests starting in the same tick would share a data folder, and the first
    // to end would delete it under the other.
    rand::random()
}

struct Ws {
    s: TcpStream,
    buf: Vec<u8>,
}

impl Ws {
    fn open(port: u16) -> Ws {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(b"GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").unwrap();
        s.set_read_timeout(Some(Duration::from_millis(50))).unwrap();
        let mut ws = Ws { s, buf: Vec::new() };
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            ws.fill();
            if let Some(p) = ws.buf.windows(4).position(|w| w == b"\r\n\r\n") {
                let head = String::from_utf8_lossy(&ws.buf[..p]).to_string();
                assert!(head.starts_with("HTTP/1.1 101"), "{head}");
                assert!(head.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
                ws.buf.drain(..p + 4);
                return ws;
            }
            assert!(Instant::now() < end, "no handshake");
        }
    }
    fn fill(&mut self) {
        let mut chunk = [0u8; 65536];
        if let Ok(n) = self.s.read(&mut chunk) {
            self.buf.extend_from_slice(&chunk[..n]);
        }
    }
    fn send(&mut self, v: Value) {
        let data = v.to_string().into_bytes();
        let key = [1u8, 2, 3, 4];
        let mut f = vec![0x81];
        if data.len() < 126 {
            f.push(0x80 | data.len() as u8);
        } else {
            f.push(0x80 | 126);
            f.extend_from_slice(&(data.len() as u16).to_be_bytes());
        }
        f.extend_from_slice(&key);
        f.extend(data.iter().enumerate().map(|(i, b)| b ^ key[i % 4]));
        self.s.write_all(&f).unwrap();
    }
    /// The next message of type `t` (others are skipped), within 5 s.
    fn expect(&mut self, t: &str) -> Value {
        let end = Instant::now() + Duration::from_secs(5);
        loop {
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
                    let v: Value = serde_json::from_slice(&data).unwrap();
                    if v["t"] == t {
                        return v;
                    }
                }
            }
            assert!(Instant::now() < end, "no {t} message");
            self.fill();
        }
    }
}

fn http(port: u16, request: &str, body: &[u8]) -> (String, Vec<u8>) {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.write_all(request.as_bytes()).unwrap();
    s.write_all(body).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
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
                return (head, out[p + 4..p + 4 + len].to_vec());
            }
        }
    }
    panic!("no answer to {request}");
}

#[test]
fn a_meeting_over_websockets_with_a_chat_file() {
    let (port, dir, _running) = server();
    let mut host = Ws::open(port);
    host.send(json!({ "t": "hello", "name": "Host" }));
    let welcome = host.expect("welcome");
    let token = welcome["token"].as_str().unwrap().to_string();
    host.send(json!({ "t": "create", "title": "E2E" }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    assert_eq!(host.expect("joined")["meeting"]["title"], "E2E");

    let mut guest = Ws::open(port);
    guest.send(json!({ "t": "hello", "name": "게스트", "device": "web" }));
    guest.expect("welcome");
    guest.send(json!({ "t": "join", "code": code.replace('-', "") }));
    let joined = guest.expect("joined");
    assert_eq!(joined["people"].as_array().unwrap().len(), 2);
    while host.expect("participant")["p"]["name"] != "게스트" {}

    // A file for the chat: uploaded with the host's token, downloadable by the guest only with theirs.
    let content = vec![7u8; 300_000];
    let (head, body) = http(port, &format!("POST /files HTTP/1.1\r\nHost: x\r\nX-Meet-Token: {token}\r\nX-File-Name: %ED%9A%8C%EC%9D%98.bin\r\nContent-Length: {}\r\n\r\n", content.len()), &content);
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    let file: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(file["name"], "회의.bin");
    host.send(json!({ "t": "chat", "text": "", "file": file }));
    let msg = guest.expect("chat");
    let id = msg["file"]["id"].as_str().unwrap();
    let (head, _) = http(port, &format!("GET /files/{id}?token=nope HTTP/1.1\r\nHost: x\r\n\r\n"), b"");
    assert!(head.starts_with("HTTP/1.1 403"), "{head}");
    let guest_token = {
        let mut g2 = Ws::open(port);
        g2.send(json!({ "t": "hello", "name": "Third" }));
        g2.expect("welcome")["token"].as_str().unwrap().to_string()
    };
    let (head, _) = http(port, &format!("GET /files/{id}?token={guest_token} HTTP/1.1\r\nHost: x\r\n\r\n"), b"");
    assert!(head.starts_with("HTTP/1.1 403"), "not in the meeting: {head}");
    let (head, got) = http(port, &format!("GET /files/{id}?token={token} HTTP/1.1\r\nHost: x\r\n\r\n"), b"");
    assert!(head.starts_with("HTTP/1.1 200") && head.contains("filename*=UTF-8''%ED%9A%8C"), "{head}");
    assert_eq!(got, content);

    host.send(json!({ "t": "end" }));
    assert_eq!(guest.expect("forced")["action"], "ended");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn stun_info_and_admin() {
    let (port, dir, running) = server();
    let udp = UdpSocket::bind("127.0.0.1:0").unwrap();
    udp.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let mut req = vec![0, 1, 0, 0, 0x21, 0x12, 0xA4, 0x42];
    req.extend_from_slice(&[5; 12]);
    udp.send_to(&req, ("127.0.0.1", port)).unwrap();
    let mut buf = [0u8; 100];
    let (n, _) = udp.recv_from(&mut buf).expect("a STUN answer");
    assert_eq!(&buf[..2], &[1, 1]);
    let seen_port = u16::from_be_bytes([buf[26], buf[27]]) ^ 0x2112;
    // Header 20 + XOR-MAPPED-ADDRESS 12 + FINGERPRINT 8 (RFC 5389 15.5, which TURN clients check).
    assert_eq!((n, seen_port), (40, udp.local_addr().unwrap().port()));

    let (_, body) = http(port, "GET /api/info HTTP/1.1\r\nHost: x\r\n\r\n", b"");
    let info: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!((info["t"].as_str(), info["port"].as_u64()), (Some("here"), Some(port as u64)));
    let (_, page) = http(port, "GET / HTTP/1.1\r\nHost: x\r\n\r\n", b"");
    assert!(!page.is_empty());

    let (head, _) = http(port, "POST /api/admin/status HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n", b"{}");
    assert!(head.starts_with("HTTP/1.1 401"), "{head}");
    running.hub.cfg.lock().unwrap().set_admin_password("pw");
    let body = br#"{"user":"admin","password":"pw"}"#;
    let (_, got) = http(port, &format!("POST /api/admin/login HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n", body.len()), body);
    let token = serde_json::from_slice::<Value>(&got).unwrap()["token"].as_str().unwrap().to_string();
    let (_, got) = http(port, &format!("POST /api/admin/status HTTP/1.1\r\nHost: x\r\nX-Admin-Token: {token}\r\nContent-Length: 2\r\n\r\n"), b"{}");
    assert_eq!(serde_json::from_slice::<Value>(&got).unwrap()["ok"]["port"].as_u64(), Some(port as u64));
    let (_, got) = http(port, "GET /admin/ HTTP/1.1\r\nHost: x\r\n\r\n", b"");
    assert!(String::from_utf8_lossy(&got).contains("<"));
    let _ = std::fs::remove_dir_all(dir);
}

/// The window's commands: a new port opens at once (the old one closes), stop closes everything,
/// start opens again, a port that is taken leaves the server as it was.
#[test]
fn the_window_moves_stops_and_starts_the_server() {
    let (port, dir, running) = server();
    let hub = running.hub.clone();
    let call = |cmd: &str, args: Value| mymeet_server::admin::call(&hub, cmd, &args, "Test");
    let mut ws = Ws::open(port);
    ws.send(json!({ "t": "hello", "name": "Kim", "device": "web", "version": "1" }));
    ws.expect("welcome");
    let status = call("status", json!({})).unwrap();
    assert_eq!(status["listening"], true);
    assert!(status["addresses"].as_array().unwrap().iter().any(|a| a == "127.0.0.1"));

    // A new port: the server answers there, not on the old one; the connection made before goes on.
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let cfg = call("setConfig", json!({ "port": free, "name": "Moved" })).unwrap();
    assert_eq!(cfg["port"], free);
    assert_eq!(cfg["name"], "Moved");
    let (head, body) = http(free, "GET /api/info HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n", b"");
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    assert!(String::from_utf8_lossy(&body).contains("Moved"));
    std::thread::sleep(Duration::from_millis(200));
    assert!(TcpStream::connect(("127.0.0.1", port)).is_err(), "the old port is closed");
    ws.send(json!({ "t": "ping" }));
    ws.expect("pong");

    // A port another program holds: refused, the settings stay as they were.
    let taken = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
    let taken_port = taken.local_addr().unwrap().port();
    let err = call("setConfig", json!({ "port": taken_port })).unwrap_err();
    assert!(err.starts_with("server.bind"), "{err}");
    assert_eq!(call("config", json!({})).unwrap()["port"], free);

    // Stop: the connection closes, nobody can connect; start: the same port again.
    call("stop", json!({})).unwrap();
    assert_eq!(call("status", json!({})).unwrap()["listening"], false);
    let end = Instant::now() + Duration::from_secs(3);
    let mut closed = false;
    while Instant::now() < end && !closed {
        let mut chunk = [0u8; 256];
        closed = matches!(ws.s.read(&mut chunk), Ok(0)) || ws.buf.first() == Some(&0x88) || chunk[0] == 0x88;
    }
    assert!(closed, "the connection was closed");
    std::thread::sleep(Duration::from_millis(200));
    assert!(TcpStream::connect(("127.0.0.1", free)).is_err(), "nobody can connect");
    call("start", json!({})).unwrap();
    let (head, _) = http(free, "GET /api/info HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n", b"");
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");

    // A new certificate: a new fingerprint, served at once.
    let before = call("certificate", json!({})).unwrap()["fingerprint"].clone();
    let after = call("newCertificate", json!({})).unwrap()["fingerprint"].clone();
    assert_ne!(before, after);
    assert_eq!(call("status", json!({})).unwrap()["fingerprint"], after);
    assert_eq!(call("nothing", json!({})).unwrap_err(), "unknown");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The browser admin console is built into the program: its pages at /admin/ (index, modules, icons,
/// the build's information), the server's own pages at /pages/; then every setting the GUI shows
/// goes through /api/admin/setConfig and comes back from /api/admin/config.
#[test]
fn the_console_is_built_in_and_its_settings_reach_the_server() {
    let (port, dir, running) = server();
    let get = |path: &str| http(port, &format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n"), b"");
    let (head, page) = get("/admin/");
    assert!(head.starts_with("HTTP/1.1 200") && head.contains("text/html"), "{head}");
    assert!(String::from_utf8_lossy(&page).contains("<title>MyNetMeetingServer</title>"));
    for (path, kind) in [("/admin/src/main.js", "javascript"), ("/admin/src/app.js", "javascript"), ("/admin/src/server.css", "text/css"), ("/admin/assets/icon-256.png", "image/png"), ("/admin/buildinfo.js", "javascript"), ("/admin/src/i18n/server.js", "javascript"), ("/pages/icon.svg", "image/svg+xml"), ("/admin/doc/UsersGuide.md", "markdown"), ("/admin/doc/Tutorial.en.md", "markdown"), ("/admin/doc/images/en/start.webp", "image/webp")] {
        let (head, body) = get(path);
        assert!(head.starts_with("HTTP/1.1 200") && head.contains(kind) && !body.is_empty(), "{path}: {head}");
    }
    let (_, info) = get("/admin/buildinfo.js");
    assert!(String::from_utf8_lossy(&info).contains(&format!("\"version\":\"{}\"", env!("CARGO_PKG_VERSION"))));
    let (head, _) = get("/admin/nothing.js");
    assert!(head.starts_with("HTTP/1.1 404"), "{head}");
    let (head, _) = get("/admin");
    assert!(head.starts_with("HTTP/1.1 302") && head.contains("Location: /admin/"), "{head}");
    let (_, join) = get("/");
    assert!(String::from_utf8_lossy(&join).contains("/pages/icon.svg"));

    // No admin password yet: the console cannot log in.
    let body = br#"{"user":"admin","password":"x"}"#;
    let (head, got) = http(port, &format!("POST /api/admin/login HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n", body.len()), body);
    assert!(head.starts_with("HTTP/1.1 403") && String::from_utf8_lossy(&got).contains("admin.noPassword"), "{head}");
    running.hub.cfg.lock().unwrap().set_admin_password("pw");
    let (head, got) = http(port, &format!("POST /api/admin/login HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n", body.len()), body);
    assert!(head.starts_with("HTTP/1.1 401") && String::from_utf8_lossy(&got).contains("admin.wrongPassword"), "{head}");
    let body = br#"{"user":"admin","password":"pw"}"#;
    let (_, got) = http(port, &format!("POST /api/admin/login HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n", body.len()), body);
    let token = serde_json::from_slice::<Value>(&got).unwrap()["token"].as_str().unwrap().to_string();
    let call = |cmd: &str, args: Value| -> Value {
        let body = args.to_string();
        let (_, got) = http(port, &format!("POST /api/admin/{cmd} HTTP/1.1\r\nHost: x\r\nX-Admin-Token: {token}\r\nContent-Length: {}\r\n\r\n", body.len()), body.as_bytes());
        serde_json::from_slice(&got).unwrap()
    };
    let changes = json!({
        "name": "Room server", "discovery": false, "stun": false, "createPolicy": "password", "createPassword": "make",
        "maxParticipants": 50, "maxMeetings": 7, "maxFileMb": 20, "maxMinutes": 90,
        "iceServers": [{ "urls": ["turn:relay.example:3478"], "username": "u", "credential": "c" }],
        "keepFilesHours": 12, "keepRecordingsDays": 30, "maxRecordingsGb": 5,
        "aiUrl": "http://127.0.0.1:9/v1", "aiModel": "m", "aiKey": "k",
        "sipNumber": "+1 555 0100", "sipAddress": "203.0.113.5", "rtpPortMin": 40000, "rtpPortMax": 40100
    });
    let set = call("setConfig", changes);
    assert!(set.get("ok").is_some(), "{set}");
    let cfg = call("config", json!({}))["ok"].clone();
    for key in ["name", "discovery", "stun", "createPolicy", "maxParticipants", "maxMeetings", "maxFileMb", "maxMinutes", "keepFilesHours", "keepRecordingsDays", "maxRecordingsGb", "aiUrl", "aiModel", "sipNumber", "sipAddress", "rtpPortMin", "rtpPortMax"] {
        assert!(cfg.get(key).is_some(), "config has {key}: {cfg}");
    }
    assert_eq!((cfg["name"].as_str(), cfg["maxParticipants"].as_u64(), cfg["rtpPortMax"].as_u64()), (Some("Room server"), Some(50), Some(40100)));
    assert_eq!(cfg["iceServers"][0]["username"].as_str(), Some("u"));
    // Secrets are never sent back: only whether they are set.
    assert_eq!((cfg["aiKeySet"].as_bool(), cfg["createPasswordSet"].as_bool(), cfg["adminPasswordSet"].as_bool()), (Some(true), Some(true), Some(true)));
    assert!(cfg.get("aiKey").is_none_or(|v| v.as_str().unwrap_or("").is_empty()), "{cfg}");
    // A bad RTP range and an unknown command are refused.
    assert_eq!(call("setConfig", json!({ "rtpPortMin": 50000, "rtpPortMax": 40000 }))["error"].as_str(), Some("config.rtpRange"));
    assert_eq!(call("setConfig", json!({ "sipAddress": "not an address" }))["error"].as_str(), Some("config.sipAddress"));
    assert_eq!(call("config", json!({}))["ok"]["rtpPortMin"].as_u64(), Some(40000));
    assert_eq!(call("nothing", json!({}))["error"].as_str(), Some("unknown"));
    let _ = std::fs::remove_dir_all(dir);
}

/// Settings that keep the meeting port (the SIP port alone) and a restart reuse the open sockets:
/// nothing fails with "address in use", and STUN still answers on the same port afterwards.
#[test]
fn same_port_changes_and_restart_keep_serving() {
    let (port, dir, running) = server();
    let hub = &running.hub;
    let free_udp = UdpSocket::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let set = mymeet_server::admin::call(hub, "setConfig", &json!({ "sipPort": free_udp }), "test");
    assert!(set.is_ok(), "{set:?}");
    assert_eq!(hub.sip_port.load(std::sync::atomic::Ordering::Relaxed), free_udp);
    let set = mymeet_server::admin::call(hub, "setConfig", &json!({ "sipPort": 0, "name": "Same port" }), "test");
    assert!(set.is_ok(), "{set:?}");
    let restarted = mymeet_server::admin::call(hub, "restart", &json!({}), "test");
    assert!(restarted.is_ok(), "{restarted:?}");
    let udp = UdpSocket::bind("127.0.0.1:0").unwrap();
    udp.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let mut req = vec![0, 1, 0, 0, 0x21, 0x12, 0xA4, 0x42];
    req.extend_from_slice(&[9; 12]);
    udp.send_to(&req, ("127.0.0.1", port)).unwrap();
    let mut buf = [0u8; 100];
    assert!(udp.recv_from(&mut buf).is_ok(), "STUN answers after the restart");
    let (head, _) = http(port, "GET /api/info HTTP/1.1\r\nHost: x\r\n\r\n", b"");
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    let _ = std::fs::remove_dir_all(dir);
}

/// A CalDAV calendar on this computer (one collection, signed in as ann:pw), kept in memory.
fn fake_caldav() -> (String, std::sync::Arc<std::sync::Mutex<std::collections::BTreeMap<String, String>>>) {
    use std::collections::BTreeMap;
    use std::sync::{Arc, Mutex};
    let store: Arc<Mutex<BTreeMap<String, String>>> = Arc::new(Mutex::new(BTreeMap::new()));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}/cal/ann/", listener.local_addr().unwrap().port());
    let objects = store.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut s) = stream else { continue };
            let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
            let mut buf = Vec::new();
            let mut chunk = [0u8; 8192];
            let (head, body) = loop {
                let n = s.read(&mut chunk).unwrap_or(0);
                buf.extend_from_slice(&chunk[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buf[..p]).to_string();
                    let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                    if buf.len() >= p + 4 + len || n == 0 {
                        break (head, String::from_utf8_lossy(&buf[p + 4..]).to_string());
                    }
                }
                if n == 0 {
                    break (String::new(), String::new());
                }
            };
            let mut words = head.split_whitespace();
            let (method, path) = (words.next().unwrap_or("").to_string(), words.next().unwrap_or("").to_string());
            let reply = |s: &mut TcpStream, status: &str, body: &str| {
                let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: application/xml; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            };
            if !head.contains("Authorization: Basic YW5uOnB3") {
                reply(&mut s, "401 Unauthorized", "");
                continue;
            }
            let esc = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
            match method.as_str() {
                "PROPFIND" => reply(&mut s, "207 Multi-Status", &format!("<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\"><d:response><d:href>{path}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>")),
                "PUT" => {
                    objects.lock().unwrap().insert(path, body);
                    reply(&mut s, "201 Created", "");
                }
                "DELETE" => {
                    let gone = objects.lock().unwrap().remove(&path).is_some();
                    reply(&mut s, if gone { "204 No Content" } else { "404 Not Found" }, "");
                }
                "REPORT" => {
                    let list: String = objects.lock().unwrap().iter().map(|(href, data)| format!("<d:response><d:href>{href}</d:href><d:propstat><d:prop><d:getetag>\"1\"</d:getetag><c:calendar-data>{}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>", esc(data))).collect();
                    reply(&mut s, "207 Multi-Status", &format!("<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\">{list}</d:multistatus>"));
                }
                _ => reply(&mut s, "405 Method Not Allowed", ""),
            }
        }
    });
    (url, store)
}

/// Two-way calendar sync: meetings go to the CalDAV calendar as they are scheduled, changed and
/// removed; moving or deleting them in the calendar changes the meetings, and the app hears of it.
#[test]
fn meetings_and_a_caldav_calendar_follow_each_other() {
    let (port, dir, running) = server();
    let (url, store) = fake_caldav();
    let key = "calendarkey0123456789abcdef";
    let mut ws = Ws::open(port);
    ws.send(json!({ "t": "hello", "name": "Ann" }));
    ws.expect("welcome");
    ws.send(json!({ "t": "caldav", "op": "set", "calendar": key, "url": url, "user": "ann", "password": "wrong", "base": "https://meet.example" }));
    assert_eq!(ws.expect("error")["code"].as_str(), Some("caldav.denied"));
    ws.send(json!({ "t": "caldav", "op": "set", "calendar": key, "url": url, "user": "ann", "password": "pw", "base": "https://meet.example" }));
    assert_eq!(ws.expect("caldav")["on"], true);
    let start = 1_893_456_000_000u64; // 2030-01-01T00:00:00Z
    ws.send(json!({ "t": "schedule", "calendar": key, "title": "Planning", "start": start, "minutes": 30 }));
    let s = ws.expect("scheduled");
    let (code, host_key) = (s["code"].as_str().unwrap().to_string(), s["hostKey"].as_str().unwrap().to_string());
    let digits: String = code.chars().filter(char::is_ascii_digit).collect();
    let path = format!("/cal/ann/{digits}.ics");
    let wait = |what: &str, f: &dyn Fn(&std::collections::BTreeMap<String, String>) -> bool| {
        let end = Instant::now() + Duration::from_secs(5);
        while !f(&store.lock().unwrap()) {
            assert!(Instant::now() < end, "{what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    wait("the meeting is written to the calendar", &|m| m.get(&path).is_some_and(|t| t.contains("SUMMARY:Planning") && t.contains("DTSTART:20300101T000000Z") && t.contains("URL:https://meet.example/#")));
    // Moved an hour later, made an hour long and renamed in the calendar program (in Seoul's time).
    let moved = format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTIMEZONE\r\nTZID:Asia/Seoul\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0900\r\nTZOFFSETTO:+0900\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:{digits}@mynetmeeting\r\nDTSTART;TZID=Asia/Seoul:20300101T100000\r\nDTEND;TZID=Asia/Seoul:20300101T110000\r\nSUMMARY:Planning (moved)\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
    store.lock().unwrap().insert(path.clone(), moved);
    ws.send(json!({ "t": "caldav", "op": "sync", "calendar": key }));
    let end = Instant::now() + Duration::from_secs(5);
    let seen = loop {
        let v = ws.expect("caldav");
        if v["items"].as_array().is_some_and(|l| l.iter().any(|i| i["title"] == "Planning (moved)")) {
            break v;
        }
        assert!(Instant::now() < end, "the change came back");
    };
    let item = seen["items"].as_array().unwrap().iter().find(|i| i["code"] == code.as_str()).unwrap().clone();
    assert_eq!((item["start"].as_u64(), item["minutes"].as_u64()), (Some(start + 3_600_000), Some(60)));
    // Changed in the app: written again.
    ws.send(json!({ "t": "schedule", "calendar": key, "code": code, "hostKey": host_key, "title": "Planning", "start": start, "minutes": 45 }));
    ws.expect("scheduled");
    wait("the change in the app reaches the calendar", &|m| m.get(&path).is_some_and(|t| t.contains("DTEND:20300101T004500Z")));
    // Deleted in the calendar: the meeting goes, and the app is told.
    store.lock().unwrap().remove(&path);
    ws.send(json!({ "t": "caldav", "op": "sync", "calendar": key }));
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        let v = ws.expect("caldav");
        if v["removed"].as_array().is_some_and(|l| l.iter().any(|c| c == code.as_str())) {
            assert!(v["items"].as_array().unwrap().is_empty());
            break;
        }
        assert!(Instant::now() < end, "the deletion came back");
    }
    ws.send(json!({ "t": "lookup", "code": code }));
    assert!(ws.expect("lookup")["found"].is_null());
    // A meeting removed in the app leaves the calendar.
    ws.send(json!({ "t": "schedule", "calendar": key, "title": "Second", "start": start, "minutes": 30 }));
    let s = ws.expect("scheduled");
    let code2 = s["code"].as_str().unwrap().to_string();
    let path2 = format!("/cal/ann/{}.ics", code2.chars().filter(char::is_ascii_digit).collect::<String>());
    wait("the second meeting is written", &|m| m.contains_key(&path2));
    ws.send(json!({ "t": "unschedule", "code": code2, "hostKey": s["hostKey"] }));
    wait("the removed meeting leaves the calendar", &|m| !m.contains_key(&path2));
    // Turned off.
    ws.send(json!({ "t": "caldav", "op": "set", "calendar": key, "url": "" }));
    let end = Instant::now() + Duration::from_secs(5);
    while ws.expect("caldav")["on"] != false {
        assert!(Instant::now() < end, "sync turned off");
    }
    drop(running);
    let _ = std::fs::remove_dir_all(dir);
}

/// A free TCP port on this computer.
fn free_tcp_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

/// Reads one TPKT packet (a Q.931 message) within 5 s.
fn q931(s: &mut TcpStream) -> mymeet_server::h323::Q931 {
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut head = [0u8; 4];
    s.read_exact(&mut head).unwrap();
    let mut body = vec![0u8; u16::from_be_bytes([head[2], head[3]]) as usize - 4];
    s.read_exact(&mut body).unwrap();
    mymeet_server::h323::parse_q931(&body).unwrap()
}

#[test]
fn a_room_system_calls_in_over_h323() {
    use mymeet_server::h323::{self, kind, sample};
    use mymeet_server::per::{schema, unhex};
    let h323_port = free_tcp_port();
    let dir = std::env::temp_dir().join(format!("mymeet-e2e-{}-{}", std::process::id(), rand_u32()));
    let running = start(Options { data_dir: dir.clone(), web_root: None, port: Some(0), quiet: true, ephemeral: true, sip_port: Some(0), h323_port: Some(h323_port), ai_url: None, listen: true }).expect("server starts");
    let mut host = Ws::open(running.port);
    host.send(json!({ "t": "hello", "name": "Host" }));
    assert_eq!(host.expect("welcome")["sip"]["h323"], h323_port, "the app learns where room systems call");
    host.send(json!({ "t": "create", "title": "Board", "settings": { "waitingRoom": false } }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    host.expect("joined");

    // The room system: its sound on one UDP port, its video on another.
    let audio = UdpSocket::bind("127.0.0.1:0").unwrap();
    let video = UdpSocket::bind("127.0.0.1:0").unwrap();
    let (ap, vp) = (audio.local_addr().unwrap().port(), video.local_addr().unwrap().port());
    let msd = json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 4242 } } });
    let mut s = TcpStream::connect(("127.0.0.1", h323_port)).unwrap();
    s.write_all(&sample::setup(&code.replace('-', ""), sample::offer([127, 0, 0, 1], ap, vp), &[h323::capabilities(1), msd])).unwrap();
    let proceeding = q931(&mut s);
    assert_eq!((proceeding.kind, proceeding.from_called, proceeding.crv), (kind::CALL_PROCEEDING, true, 0x1234));
    let connect = q931(&mut s);
    assert_eq!(connect.kind, kind::CONNECT);
    let (name, body) = connect.body().unwrap();
    assert_eq!(name, "connect");
    assert_eq!(body["callIdentifier"]["guid"], "a1a2a3a4a5a6a7a8a9aaabacadaeafb0");
    // Fast Connect: four channels (sound and video, both ways); this side's sound address.
    let answers: Vec<Value> = body["fastStart"].as_array().unwrap().iter().map(|h| schema().decode(h323::OLC, &unhex(h.as_str().unwrap()).unwrap()).unwrap()).collect();
    assert_eq!(answers.len(), 4);
    let server_audio = h323::from_h245_address(&answers[0]["forwardLogicalChannelParameters"]["multiplexParameters"]["h2250LogicalChannelParameters"]["mediaChannel"]).unwrap();
    assert_eq!(answers[0]["forwardLogicalChannelParameters"]["dataType"], json!({ "audioData": { "g711Ulaw64k": 20 } }));
    // H.245 in the tunnel: the capability set and the master/slave determination acknowledged; its own capabilities.
    let tunnel = connect.h245();
    assert!(tunnel.iter().any(|m| m.pointer("/response/terminalCapabilitySetAck/sequenceNumber") == Some(&json!(1))));
    assert!(tunnel.iter().any(|m| m.pointer("/response/masterSlaveDeterminationAck").is_some()));
    assert!(tunnel.iter().any(|m| m.pointer("/request/terminalCapabilitySet").is_some()));

    // In the meeting under its H.323 ID, as a phone line carried by the host's window.
    let id = loop {
        let p = host.expect("participant");
        if p["p"]["name"] == "Board room" {
            assert_eq!(p["p"]["device"], "phone");
            break p["p"]["id"].as_u64().unwrap();
        }
    };
    assert_eq!(host.expect("phoneBridge")["on"], true);
    // Its sound reaches the bridge…
    let tone: Vec<u8> = mymeet_server::sip::tone(&[(440.0, 400)]).iter().map(|x| mymeet_server::sip::ulaw_encode(x.saturating_mul(4))).collect();
    let mut seq = 1u16;
    let mut got = None;
    let end = Instant::now() + Duration::from_secs(5);
    while got.is_none() && Instant::now() < end {
        for chunk in tone.chunks(160) {
            let mut pkt = vec![0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x12, 0x34];
            pkt[2..4].copy_from_slice(&seq.to_be_bytes());
            pkt[4..8].copy_from_slice(&(u32::from(seq) * 160).to_be_bytes());
            pkt.extend_from_slice(chunk);
            audio.send_to(&pkt, server_audio).unwrap();
            seq = seq.wrapping_add(1);
        }
        host.s.set_read_timeout(Some(Duration::from_millis(50))).unwrap();
        let t0 = Instant::now();
        while t0.elapsed() < Duration::from_millis(300) {
            host.fill();
            if host.buf.windows(12).any(|w| w == b"\"phoneAudio\"") {
                got = Some(host.expect("phoneAudio"));
                break;
            }
        }
    }
    assert_eq!(got.expect("the caller's sound at the bridge")["id"], id);
    // …and the meeting's sound reaches the room system (RTP to the address it gave).
    use base64::Engine;
    let loud: Vec<u8> = mymeet_server::sip::tone(&[(300.0, 200)]).iter().map(|x| mymeet_server::sip::ulaw_encode(x.saturating_mul(4))).collect();
    audio.set_read_timeout(Some(Duration::from_millis(100))).unwrap();
    let mut heard = false;
    let end = Instant::now() + Duration::from_secs(5);
    while !heard && Instant::now() < end {
        host.send(json!({ "t": "phoneAudio", "id": id, "d": base64::engine::general_purpose::STANDARD.encode(&loud) }));
        let mut buf = [0u8; 2048];
        while let Ok((n, _)) = audio.recv_from(&mut buf) {
            if n == 172 && buf[1] & 0x7f == 0 && buf[12..n].iter().any(|b| *b != 0xff && *b != 0x7f) {
                heard = true;
                break;
            }
        }
    }
    assert!(heard, "the meeting's sound at the room system");
    // The keypad over H.245: *6 turns its microphone off.
    let keys = json!({ "indication": { "userInput": { "alphanumeric": "*6" } } });
    s.write_all(&h323::build_q931(0x1234, false, kind::FACILITY, &[], Some(&h323::uu("empty", Value::Null, &[keys]).unwrap())).unwrap()).unwrap();
    loop {
        let p = host.expect("participant");
        if p["p"]["id"] == id && p["p"]["audio"] == false {
            break;
        }
    }
    // The meeting ends: the call is closed (endSession, then ReleaseComplete).
    host.send(json!({ "t": "end" }));
    let mut seen = Vec::new();
    loop {
        let m = q931(&mut s);
        let end = m.h245().iter().any(|x| x.pointer("/command/endSessionCommand").is_some());
        seen.push((m.kind, end));
        if m.kind == kind::RELEASE_COMPLETE {
            break;
        }
    }
    assert!(seen.contains(&(kind::FACILITY, true)), "{seen:?}");
    let _ = std::fs::remove_dir_all(dir);
}

/// A server taking H.323 calls (on a free port).
fn server_h323() -> (std::path::PathBuf, mymeet_server::Running) {
    let dir = std::env::temp_dir().join(format!("mymeet-e2e-{}-{}", std::process::id(), rand_u32()));
    let running = start(Options { data_dir: dir.clone(), web_root: None, port: Some(0), quiet: true, ephemeral: true, sip_port: Some(0), h323_port: Some(free_tcp_port()), ai_url: None, listen: true }).expect("server starts");
    (dir, running)
}

/// A host in a new meeting (no waiting room): the host's connection and the meeting code.
fn host_meeting(port: u16) -> (Ws, String) {
    let mut host = Ws::open(port);
    host.send(json!({ "t": "hello", "name": "Host" }));
    host.expect("welcome");
    host.send(json!({ "t": "create", "title": "Board", "settings": { "waitingRoom": false } }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    host.expect("joined");
    (host, code)
}

/// The participant of that name (a phone line), when it joins.
fn participant_named(host: &mut Ws, name: &str) -> u64 {
    loop {
        let p = host.expect("participant");
        if p["p"]["name"] == name {
            assert_eq!(p["p"]["device"], "phone");
            return p["p"]["id"].as_u64().unwrap();
        }
    }
}

/// G.711 µ-law from the room system reaches the meeting's phone bridge.
fn sound_reaches_bridge(host: &mut Ws, audio: &UdpSocket, to: std::net::SocketAddr, id: u64) {
    let tone: Vec<u8> = mymeet_server::sip::tone(&[(440.0, 400)]).iter().map(|x| mymeet_server::sip::ulaw_encode(x.saturating_mul(4))).collect();
    let mut seq = 1u16;
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        for chunk in tone.chunks(160) {
            let mut pkt = vec![0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x12, 0x34];
            pkt[2..4].copy_from_slice(&seq.to_be_bytes());
            pkt[4..8].copy_from_slice(&(u32::from(seq) * 160).to_be_bytes());
            pkt.extend_from_slice(chunk);
            audio.send_to(&pkt, to).unwrap();
            seq = seq.wrapping_add(1);
        }
        host.s.set_read_timeout(Some(Duration::from_millis(50))).unwrap();
        let t0 = Instant::now();
        while t0.elapsed() < Duration::from_millis(300) {
            host.fill();
            if host.buf.windows(12).any(|w| w == b"\"phoneAudio\"") {
                assert_eq!(host.expect("phoneAudio")["id"], id);
                return;
            }
        }
    }
    panic!("the caller's sound is not at the bridge");
}

/// The meeting's sound reaches the room system (RTP, payload type `pt`, to where it receives).
fn meeting_sound_reaches(host: &mut Ws, id: u64, audio: &UdpSocket, pt: u8) {
    use base64::Engine;
    let loud: Vec<u8> = mymeet_server::sip::tone(&[(300.0, 200)]).iter().map(|x| mymeet_server::sip::ulaw_encode(x.saturating_mul(4))).collect();
    audio.set_read_timeout(Some(Duration::from_millis(100))).unwrap();
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        host.send(json!({ "t": "phoneAudio", "id": id, "d": base64::engine::general_purpose::STANDARD.encode(&loud) }));
        let mut buf = [0u8; 2048];
        while let Ok((n, _)) = audio.recv_from(&mut buf) {
            if n == 172 && buf[1] & 0x7f == pt && buf[12..n].iter().any(|b| *b != 0xff && *b != 0x7f && *b != 0xd5) {
                return;
            }
        }
    }
    panic!("the meeting's sound is not at the room system");
}

/// H.245 tunnelled in the call signalling, until one message matches (`seen` keeps the rest).
fn tunnelled_until(s: &mut TcpStream, seen: &mut Vec<Value>, want: impl Fn(&Value) -> bool) -> Value {
    loop {
        if let Some(i) = seen.iter().position(&want) {
            return seen.remove(i);
        }
        let q = q931(s);
        seen.extend(q.h245());
    }
}

/// H.245 in its own connection: one message (TPKT, PER).
fn h245_read(s: &mut TcpStream) -> Value {
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut head = [0u8; 4];
    s.read_exact(&mut head).unwrap();
    let mut body = vec![0u8; u16::from_be_bytes([head[2], head[3]]) as usize - 4];
    s.read_exact(&mut body).unwrap();
    mymeet_server::per::schema().decode(mymeet_server::h323::MSC, &body).unwrap()
}

fn h245_write(s: &mut TcpStream, m: &Value) {
    let b = mymeet_server::per::schema().encode(mymeet_server::h323::MSC, m).unwrap();
    let mut out = vec![3, 0];
    out.extend_from_slice(&((b.len() + 4) as u16).to_be_bytes());
    out.extend(b);
    s.write_all(&out).unwrap();
}

fn h245_until(s: &mut TcpStream, seen: &mut Vec<Value>, want: impl Fn(&Value) -> bool) -> Value {
    loop {
        if let Some(i) = seen.iter().position(&want) {
            return seen.remove(i);
        }
        let m = h245_read(s);
        seen.push(m);
    }
}

fn opens(m: &Value, audio: bool) -> bool {
    m.pointer("/request/openLogicalChannel/forwardLogicalChannelParameters/dataType").is_some_and(|d| d.get(if audio { "audioData" } else { "videoData" }).is_some())
}

fn acks(m: &Value, n: i64) -> bool {
    m.pointer("/response/openLogicalChannelAck/forwardLogicalChannelNumber") == Some(&json!(n))
}

fn olc_number(m: &Value) -> i64 {
    m["request"]["openLogicalChannel"]["forwardLogicalChannelNumber"].as_i64().unwrap()
}

fn reject(n: i64) -> Value {
    json!({ "response": { "openLogicalChannelReject": { "forwardLogicalChannelNumber": n, "cause": { "dataTypeNotSupported": null } } } })
}

fn ack_media(m: &Value) -> std::net::SocketAddr {
    mymeet_server::h323::from_h245_address(&m["response"]["openLogicalChannelAck"]["forwardMultiplexAckParameters"]["h2250LogicalChannelAckParameters"]["mediaChannel"]).unwrap()
}

/// Without Fast Connect (H.245 tunnelled): capabilities and master/slave determination, then each
/// side opens the channel it sends on, and the sound goes both ways.
#[test]
fn a_room_system_without_fast_connect_opens_channels_by_h245() {
    use mymeet_server::h323::{self, kind, sample};
    let (dir, running) = server_h323();
    let h323_port = running.hub.h323_port.load(std::sync::atomic::Ordering::Relaxed);
    let (mut host, code) = host_meeting(running.port);
    let audio = UdpSocket::bind("127.0.0.1:0").unwrap();
    let here = audio.local_addr().unwrap();
    let msd = json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 4242 } } });
    let mut s = TcpStream::connect(("127.0.0.1", h323_port)).unwrap();
    s.write_all(&sample::setup(&code.replace('-', ""), vec![], &[sample::capabilities(1), msd])).unwrap();
    assert_eq!(q931(&mut s).kind, kind::CALL_PROCEEDING);
    let connect = q931(&mut s);
    assert_eq!(connect.kind, kind::CONNECT);
    assert!(connect.body().unwrap().1.get("fastStart").is_none(), "no Fast Connect to answer");
    let mut seen = connect.h245();
    tunnelled_until(&mut s, &mut seen, |m| m.pointer("/response/terminalCapabilitySetAck").is_some());
    let ack = tunnelled_until(&mut s, &mut seen, |m| m.pointer("/response/masterSlaveDeterminationAck").is_some());
    assert_eq!(ack["response"]["masterSlaveDeterminationAck"]["decision"], json!({ "master": null }), "the room system is master");
    tunnelled_until(&mut s, &mut seen, |m| m.pointer("/request/terminalCapabilitySet").is_some());
    let its = tunnelled_until(&mut s, &mut seen, |m| m.pointer("/request/masterSlaveDetermination").is_some());
    assert_eq!(its["request"]["masterSlaveDetermination"]["terminalType"], h323::TERMINAL_TYPE);
    // The room system ends the server's determination and opens its sound channel.
    let facility = |list: &[Value]| h323::build_q931(0x1234, false, kind::FACILITY, &[], Some(&h323::uu("empty", Value::Null, list).unwrap())).unwrap();
    s.write_all(&facility(&[json!({ "response": { "masterSlaveDeterminationAck": { "decision": { "slave": null } } } }), sample::open(1, false, here)])).unwrap();
    // The server opens its sound and video channels, and takes the room system's.
    let sound = tunnelled_until(&mut s, &mut seen, |m| opens(m, true));
    assert!(sound.pointer("/request/openLogicalChannel/forwardLogicalChannelParameters/dataType/audioData/g711Ulaw64k").is_some());
    let video = tunnelled_until(&mut s, &mut seen, |m| opens(m, false));
    let taken = tunnelled_until(&mut s, &mut seen, |m| acks(m, 1));
    let server_audio = ack_media(&taken);
    s.write_all(&facility(&[sample::open_ack(olc_number(&sound), here), reject(olc_number(&video))])).unwrap();
    let id = participant_named(&mut host, "Board room");
    assert_eq!(host.expect("phoneBridge")["on"], true);
    sound_reaches_bridge(&mut host, &audio, server_audio, id);
    meeting_sound_reaches(&mut host, id, &audio, 0);
    // The room system ends the session: the server releases the call, and the line leaves.
    s.write_all(&facility(&[json!({ "command": { "endSessionCommand": { "disconnect": null } } })])).unwrap();
    loop {
        if q931(&mut s).kind == kind::RELEASE_COMPLETE {
            break;
        }
    }
    loop {
        if host.expect("left")["id"] == id {
            break;
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// H.245 in its own TCP connection: the server says where in Connect, the room system connects.
#[test]
fn h245_in_its_own_connection() {
    use mymeet_server::h323::{self, kind, sample};
    let (dir, running) = server_h323();
    let h323_port = running.hub.h323_port.load(std::sync::atomic::Ordering::Relaxed);
    let (mut host, code) = host_meeting(running.port);
    let audio = UdpSocket::bind("127.0.0.1:0").unwrap();
    let here = audio.local_addr().unwrap();
    let mut s = TcpStream::connect(("127.0.0.1", h323_port)).unwrap();
    s.write_all(&sample::setup_with(&format!("{}*", code.replace('-', "")), vec![], &[], false, None)).unwrap();
    assert_eq!(q931(&mut s).kind, kind::CALL_PROCEEDING);
    let connect = q931(&mut s);
    assert_eq!(connect.kind, kind::CONNECT);
    assert_eq!(connect.uu.as_ref().unwrap()["h323-uu-pdu"]["h245Tunnelling"], false);
    let at = h323::from_h225_address(&connect.body().unwrap().1["h245Address"]).expect("Connect says where H.245 goes");
    let mut h = TcpStream::connect(at).unwrap();
    let mut seen = Vec::new();
    h245_until(&mut h, &mut seen, |m| m.pointer("/request/terminalCapabilitySet").is_some());
    h245_until(&mut h, &mut seen, |m| m.pointer("/request/masterSlaveDetermination").is_some());
    // Sound only: no video capability, so the server opens no video channel.
    let mut caps = sample::capabilities(1);
    caps["request"]["terminalCapabilitySet"]["capabilityTable"].as_array_mut().unwrap().retain(|e| e["capability"].get("receiveVideoCapability").is_none());
    h245_write(&mut h, &caps);
    h245_write(&mut h, &json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 7 } } }));
    h245_write(&mut h, &sample::open(1, false, here));
    h245_until(&mut h, &mut seen, |m| m.pointer("/response/terminalCapabilitySetAck").is_some());
    h245_until(&mut h, &mut seen, |m| m.pointer("/response/masterSlaveDeterminationAck").is_some());
    let taken = h245_until(&mut h, &mut seen, |m| acks(m, 1));
    let sound = h245_until(&mut h, &mut seen, |m| opens(m, true));
    h245_write(&mut h, &json!({ "response": { "masterSlaveDeterminationAck": { "decision": { "slave": null } } } }));
    h245_write(&mut h, &sample::open_ack(olc_number(&sound), here));
    let id = participant_named(&mut host, "Board room");
    meeting_sound_reaches(&mut host, id, &audio, 0);
    sound_reaches_bridge(&mut host, &audio, ack_media(&taken), id);
    assert!(!seen.iter().any(|m| opens(m, false)), "{seen:?}");
    // The keypad over H.245: *6 turns the microphone off.
    h245_write(&mut h, &json!({ "indication": { "userInput": { "alphanumeric": "*6" } } }));
    loop {
        let p = host.expect("participant");
        if p["p"]["id"] == id && p["p"]["audio"] == false {
            break;
        }
    }
    // The host ends the meeting: endSession over H.245, ReleaseComplete over the call signalling.
    host.send(json!({ "t": "end" }));
    h245_until(&mut h, &mut seen, |m| m.pointer("/command/endSessionCommand").is_some());
    loop {
        if q931(&mut s).kind == kind::RELEASE_COMPLETE {
            break;
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// A host calls a room system: Setup with this side's Fast Connect proposals, Alerting, Connect with
/// the answers; then a busy one.
#[test]
fn a_host_calls_a_room_system_over_h323() {
    use mymeet_server::h323::{self, kind, sample};
    use mymeet_server::per::hex;
    let (dir, running) = server_h323();
    let (mut host, _code) = host_meeting(running.port);
    let callee = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let cport = callee.local_addr().unwrap().port();
    let audio = UdpSocket::bind("127.0.0.1:0").unwrap();
    let here = audio.local_addr().unwrap();
    let number = format!("h323:board@127.0.0.1:{cport}");
    host.send(json!({ "t": "host", "action": "dialOut", "number": number, "name": "Board" }));
    assert_eq!(host.expect("dial")["state"], "calling");
    let (mut s, _) = callee.accept().unwrap();
    let setup = q931(&mut s);
    assert_eq!((setup.kind, setup.from_called), (kind::SETUP, false));
    let (_, body) = setup.body().unwrap();
    assert_eq!(body["destinationAddress"], json!([{ "h323-ID": "board" }]));
    let offered = h323::proposals(body["fastStart"].as_array().unwrap());
    assert_eq!(offered.len(), 6, "G.711 µ-law and A-law, H.264, each both ways");
    assert!(setup.h245().iter().any(|m| m.pointer("/request/terminalCapabilitySet").is_some()), "H.245 tunnelled in the Setup");
    let crv = setup.crv;
    let send = |s: &mut TcpStream, k: u8, name: &str, v: Value| s.write_all(&h323::build_q931(crv, true, k, &[], Some(&h323::uu(name, v, &[]).unwrap())).unwrap()).unwrap();
    let base = json!({ "protocolIdentifier": h323::H225_PROTOCOL, "destinationInfo": { "terminal": {}, "mc": false, "undefinedNode": false }, "callIdentifier": body["callIdentifier"], "multipleCalls": false, "maintainConnection": false });
    send(&mut s, kind::ALERTING, "alerting", base.clone());
    assert_eq!(host.expect("dial")["state"], "ringing");
    // The room system takes µ-law both ways (no video): where it receives, and its channel number.
    let to_it = offered.iter().find(|p| p.caller_sends && p.codec == h323::Codec::Pcmu).unwrap();
    let from_it = offered.iter().find(|p| !p.caller_sends && p.codec == h323::Codec::Pcmu).unwrap();
    let server_audio = from_it.media.unwrap();
    let mut connect = base.clone();
    connect["conferenceID"] = body["conferenceID"].clone();
    connect["fastStart"] = json!([hex(&h323::answer(to_it, here, 0).unwrap()), hex(&h323::answer(from_it, here, 1).unwrap())]);
    send(&mut s, kind::CONNECT, "connect", connect);
    assert_eq!(host.expect("dial")["state"], "answered");
    let id = participant_named(&mut host, "Board");
    meeting_sound_reaches(&mut host, id, &audio, 0);
    sound_reaches_bridge(&mut host, &audio, server_audio, id);
    // The room system hangs up: the line leaves.
    s.write_all(&h323::build_q931(crv, true, kind::RELEASE_COMPLETE, &[(0x08, vec![0x80, 0x90])], Some(&h323::uu("releaseComplete", json!({ "protocolIdentifier": h323::H225_PROTOCOL, "reason": { "undefinedReason": null } }), &[]).unwrap())).unwrap()).unwrap();
    loop {
        if host.expect("left")["id"] == id {
            break;
        }
    }
    // Busy: ReleaseComplete, cause 17.
    host.send(json!({ "t": "host", "action": "dialOut", "number": format!("h323:127.0.0.1:{cport}") }));
    assert_eq!(host.expect("dial")["state"], "calling");
    let (mut s, _) = callee.accept().unwrap();
    let setup = q931(&mut s);
    assert!(setup.body().unwrap().1.get("destinationAddress").is_none(), "an address alone");
    s.write_all(&h323::build_q931(setup.crv, true, kind::RELEASE_COMPLETE, &[(0x08, vec![0x80, 0x91])], Some(&h323::uu("releaseComplete", json!({ "protocolIdentifier": h323::H225_PROTOCOL, "reason": { "inConf": null } }), &[]).unwrap())).unwrap()).unwrap();
    assert_eq!(host.expect("dial")["state"], "busy");
    // An alias alone needs a gatekeeper; nonsense is refused.
    host.send(json!({ "t": "host", "action": "dialOut", "number": "h323:board" }));
    assert_eq!(host.expect("error")["code"], "dial.noGatekeeper");
    host.send(json!({ "t": "host", "action": "dialOut", "number": "h323:a@b@c" }));
    assert_eq!(host.expect("error")["code"], "dial.badNumber");
    let _ = sample::offer;
    let _ = std::fs::remove_dir_all(dir);
}

/// A gatekeeper: registration (and its keep-alive), admission and disengage for each call, its
/// information request and unregistration, and the server's unregistration when it stops.
#[test]
fn the_server_registers_with_a_gatekeeper() {
    use mymeet_server::h323::{self, kind, sample};
    use mymeet_server::h323ras;
    let gk = UdpSocket::bind("127.0.0.1:0").unwrap();
    gk.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let (dir, running) = server_h323();
    let hub = running.hub.clone();
    let h323_port = hub.h323_port.load(std::sync::atomic::Ordering::Relaxed);
    {
        let mut c = hub.cfg.lock().unwrap();
        c.h323_gatekeeper = gk.local_addr().unwrap().to_string();
        c.h323_alias = "meet, 4000".into();
    }
    h323ras::start(&hub, hub.generation.load(std::sync::atomic::Ordering::SeqCst));
    let mut buf = [0u8; 8192];
    let mut next = |want: &str| -> (Value, std::net::SocketAddr) {
        loop {
            let (n, from) = gk.recv_from(&mut buf).unwrap_or_else(|_| panic!("no {want}"));
            let m = h323ras::decode(&buf[..n]).unwrap();
            if let Some(v) = m.get(want) {
                return (v.clone(), from);
            }
        }
    };
    let (rrq, ras) = next("registrationRequest");
    assert_eq!(rrq["terminalAlias"], json!([{ "h323-ID": "meet" }, { "dialledDigits": "4000" }]));
    assert_eq!(h323::from_h225_address(&rrq["callSignalAddress"][0]).unwrap().port(), h323_port);
    assert_eq!(rrq["keepAlive"], false);
    let reply = |m: Value| {
        gk.send_to(&h323ras::encode(&m).unwrap(), ras).unwrap();
    };
    reply(json!({ "registrationConfirm": { "requestSeqNum": rrq["requestSeqNum"], "protocolIdentifier": h323::H225_PROTOCOL, "callSignalAddress": [], "gatekeeperIdentifier": "GK", "endpointIdentifier": "EP1", "timeToLive": 30 } }));
    let end = Instant::now() + Duration::from_secs(5);
    while hub.ras.lock().unwrap().as_ref().and_then(|r| r.registered()).is_none() {
        assert!(Instant::now() < end, "not registered");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(hub.status()["h323Ras"]["status"], "registered");
    // A room system calls in: admission first.
    let (mut host, code) = host_meeting(running.port);
    let audio = UdpSocket::bind("127.0.0.1:0").unwrap();
    let ap = audio.local_addr().unwrap().port();
    let mut s = TcpStream::connect(("127.0.0.1", h323_port)).unwrap();
    s.write_all(&sample::setup(&code.replace('-', ""), sample::offer([127, 0, 0, 1], ap, ap + 10), &[])).unwrap();
    let (arq, _) = next("admissionRequest");
    assert_eq!((arq["answerCall"].as_bool(), arq["endpointIdentifier"].as_str(), arq["callReferenceValue"].as_u64()), (Some(true), Some("EP1"), Some(0x1234)));
    reply(json!({ "admissionConfirm": { "requestSeqNum": arq["requestSeqNum"], "bandWidth": 7680, "callModel": { "direct": null }, "destCallSignalAddress": h323::h225_address(format!("127.0.0.1:{h323_port}").parse().unwrap()) } }));
    assert_eq!(q931(&mut s).kind, kind::CALL_PROCEEDING);
    assert_eq!(q931(&mut s).kind, kind::CONNECT);
    let id = participant_named(&mut host, "Board room");
    // It hangs up: disengage.
    s.write_all(&h323::build_q931(0x1234, false, kind::RELEASE_COMPLETE, &[(0x08, vec![0x80, 0x90])], Some(&h323::uu("releaseComplete", json!({ "protocolIdentifier": h323::H225_PROTOCOL, "reason": { "undefinedReason": null } }), &[]).unwrap())).unwrap()).unwrap();
    let (drq, _) = next("disengageRequest");
    assert_eq!((drq["answeredCall"].as_bool(), drq["callReferenceValue"].as_u64()), (Some(true), Some(0x1234)));
    reply(json!({ "disengageConfirm": { "requestSeqNum": drq["requestSeqNum"] } }));
    loop {
        if host.expect("left")["id"] == id {
            break;
        }
    }
    // A host calls an alias: the gatekeeper says where it is; it is refused there.
    let callee = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    host.send(json!({ "t": "host", "action": "dialOut", "number": "h323:4001" }));
    let (arq, _) = next("admissionRequest");
    assert_eq!((arq["answerCall"].as_bool(), &arq["destinationInfo"]), (Some(false), &json!([{ "dialledDigits": "4001" }])));
    reply(json!({ "admissionConfirm": { "requestSeqNum": arq["requestSeqNum"], "bandWidth": 7680, "callModel": { "direct": null }, "destCallSignalAddress": h323::h225_address(callee.local_addr().unwrap()) } }));
    let (mut c, _) = callee.accept().unwrap();
    let setup = q931(&mut c);
    assert_eq!(setup.ie(0x70).map(|v| v[1..].to_vec()), Some(b"4001".to_vec()), "the called number");
    c.write_all(&h323::build_q931(setup.crv, true, kind::RELEASE_COMPLETE, &[(0x08, vec![0x80, 0x95])], Some(&h323::uu("releaseComplete", json!({ "protocolIdentifier": h323::H225_PROTOCOL, "reason": { "destinationRejection": null } }), &[]).unwrap())).unwrap()).unwrap();
    loop {
        let d = host.expect("dial");
        if d["state"] != "calling" {
            assert_eq!(d["state"], "declined");
            break;
        }
    }
    let (drq, _) = next("disengageRequest");
    assert_eq!(drq["answeredCall"], false);
    reply(json!({ "disengageConfirm": { "requestSeqNum": drq["requestSeqNum"] } }));
    // Refused admission: the call is not placed.
    host.send(json!({ "t": "host", "action": "dialOut", "number": "h323:4002" }));
    let (arq, _) = next("admissionRequest");
    reply(json!({ "admissionReject": { "requestSeqNum": arq["requestSeqNum"], "rejectReason": { "calledPartyNotRegistered": null } } }));
    loop {
        let d = host.expect("dial");
        if d["state"] != "calling" {
            assert_eq!(d["state"], "failed");
            assert!(d["reason"].as_str().unwrap().contains("calledPartyNotRegistered"), "{d}");
            break;
        }
    }
    // The gatekeeper asks: information, then unregistration; the server answers and registers again.
    reply(json!({ "infoRequest": { "requestSeqNum": 900, "callReferenceValue": 0 } }));
    let (irr, _) = next("infoRequestResponse");
    assert_eq!((irr["requestSeqNum"].as_u64(), irr["endpointIdentifier"].as_str()), (Some(900), Some("EP1")));
    reply(json!({ "unregistrationRequest": { "requestSeqNum": 901, "callSignalAddress": [] } }));
    let (ucf, _) = next("unregistrationConfirm");
    assert_eq!(ucf["requestSeqNum"], 901);
    let (rrq, _) = next("registrationRequest");
    assert_eq!(rrq["keepAlive"], false, "a full registration again");
    reply(json!({ "registrationConfirm": { "requestSeqNum": rrq["requestSeqNum"], "protocolIdentifier": h323::H225_PROTOCOL, "callSignalAddress": [], "gatekeeperIdentifier": "GK", "endpointIdentifier": "EP2", "timeToLive": 10 } }));
    // The keep-alive: a lightweight registration when half the time to live is over.
    gk.set_read_timeout(Some(Duration::from_secs(9))).unwrap();
    let (rrq, _) = next("registrationRequest");
    assert_eq!((rrq["keepAlive"].as_bool(), rrq["endpointIdentifier"].as_str()), (Some(true), Some("EP2")));
    reply(json!({ "registrationConfirm": { "requestSeqNum": rrq["requestSeqNum"], "protocolIdentifier": h323::H225_PROTOCOL, "callSignalAddress": [], "endpointIdentifier": "EP2", "timeToLive": 30 } }));
    // The server stops: it unregisters.
    mymeet_server::unbind(&hub);
    let (urq, _) = next("unregistrationRequest");
    assert_eq!(urq["endpointIdentifier"], "EP2");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn safety_waiting_room_chat_reactions_order_and_practice() {
    let (port, dir, _running) = server();
    let mut host = Ws::open(port);
    host.send(json!({ "t": "hello", "name": "Host" }));
    host.expect("welcome");
    // Signed-in only needs single sign-on, which this server has not: it stays off.
    host.send(json!({ "t": "create", "title": "Safe", "settings": { "waitingRoom": true, "waitingMessage": "Soon.", "signedInOnly": true } }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    let joined = host.expect("joined");
    assert_eq!(joined["meeting"]["settings"]["signedInOnly"], false);
    host.send(json!({ "t": "host", "action": "set", "key": "signedInOnly", "value": true }));
    assert_eq!(host.expect("error")["code"], "sso.off");

    // The waiting room: its words, changed words, a message from the hosts.
    let mut a = Ws::open(port);
    a.send(json!({ "t": "hello", "name": "Ann" }));
    a.expect("welcome");
    a.send(json!({ "t": "join", "code": code }));
    assert_eq!(a.expect("waiting")["message"], "Soon.");
    host.send(json!({ "t": "host", "action": "set", "key": "waitingMessage", "value": "Ten minutes." }));
    assert_eq!(a.expect("waitingInfo")["message"], "Ten minutes.");
    host.send(json!({ "t": "host", "action": "waitingChat", "text": "Card ready, please" }));
    let w = a.expect("waitingChat");
    assert_eq!((w["name"].as_str(), w["text"].as_str()), (Some("Host"), Some("Card ready, please")));
    assert_eq!(host.expect("waitingChat")["text"], "Card ready, please");
    host.send(json!({ "t": "host", "action": "set", "key": "waitingRoom", "value": false }));
    host.send(json!({ "t": "host", "action": "admitAll" }));
    let ann = a.expect("joined")["self"]["id"].as_u64().unwrap();

    let mut b = Ws::open(port);
    b.send(json!({ "t": "hello", "name": "Ben" }));
    b.expect("welcome");
    b.send(json!({ "t": "join", "code": code }));
    let ben = b.expect("joined")["self"]["id"].as_u64().unwrap();

    // Chat: a reaction on and off, an edit by the writer only.
    a.send(json!({ "t": "chat", "to": 0, "text": "Hi" }));
    let msg = b.expect("chat")["id"].as_u64().unwrap();
    b.send(json!({ "t": "chatReact", "id": msg, "emoji": "👍" }));
    assert_eq!(a.expect("chatUpdate")["reactions"]["👍"], json!([ben]));
    b.send(json!({ "t": "chatReact", "id": msg, "emoji": "💩" }));
    assert_eq!(b.expect("error")["code"], "bad");
    b.send(json!({ "t": "chatReact", "id": msg, "emoji": "👍" }));
    assert_eq!(a.expect("chatUpdate")["reactions"], json!({}));
    b.send(json!({ "t": "chatEdit", "id": msg, "text": "Mine now" }));
    assert_eq!(b.expect("error")["code"], "chat.notYours");
    a.send(json!({ "t": "chatEdit", "id": msg, "text": "Hello" }));
    let up = b.expect("chatUpdate");
    assert_eq!((up["text"].as_str(), up["edited"].as_bool()), (Some("Hello"), Some(true)));

    // The hosts' video order for everyone (unknown ids and repeats dropped).
    host.send(json!({ "t": "host", "action": "videoOrder", "ids": [ben, 999_999, ann, ben] }));
    loop {
        let m = b.expect("meeting");
        if m["m"]["videoOrder"] == json!([ben, ann]) {
            break;
        }
    }

    // A report reaches the hosts, not the others.
    a.send(json!({ "t": "report", "id": ben, "reason": "spam", "text": "Links" }));
    let r = host.expect("report");
    assert_eq!((r["fromName"].as_str(), r["name"].as_str(), r["reason"].as_str(), r["text"].as_str()), (Some("Ann"), Some("Ben"), Some("spam"), Some("Links")));
    assert_eq!(a.expect("notice")["key"], "notice.reported");
    a.send(json!({ "t": "report", "id": ann, "reason": "spam" }));
    assert_eq!(a.expect("error")["code"], "report.noOne");

    // Suspend: sound and video off, the meeting locked, the participants' freedoms off.
    b.send(json!({ "t": "state", "audio": true, "video": true }));
    // (Two connections have no order between them: the host waits until Ben is seen talking.)
    loop {
        let p = host.expect("participant")["p"].clone();
        if p["id"] == ben && p["audio"] == true && p["video"] == true {
            break;
        }
    }
    host.send(json!({ "t": "host", "action": "suspend" }));
    assert_eq!(b.expect("forced")["action"], "mute");
    assert_eq!(b.expect("forced")["action"], "stopVideo");
    let m = loop {
        let m = b.expect("meeting")["m"].clone();
        if m["locked"] == true {
            break m;
        }
    };
    let st = &m["settings"];
    assert_eq!((st["allowUnmute"].as_bool(), st["allowVideo"].as_bool(), st["chat"].as_str(), st["share"].as_str()), (Some(false), Some(false), Some("none"), Some("hosts")));
    b.send(json!({ "t": "host", "action": "suspend" }));
    host.send(json!({ "t": "end" }));
    assert_eq!(b.expect("forced")["action"], "ended");

    // A webinar's practice session: attendees wait, then come in when it starts.
    host.send(json!({ "t": "create", "title": "Launch", "settings": { "webinar": true, "practice": true } }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    host.expect("joined");
    a.send(json!({ "t": "join", "code": code }));
    assert_eq!(a.expect("waiting")["reason"], "practice");
    host.send(json!({ "t": "host", "action": "set", "key": "practice", "value": false }));
    assert_eq!(a.expect("joined")["self"]["role"], "viewer");
    host.send(json!({ "t": "end" }));
    let _ = std::fs::remove_dir_all(dir);
}
