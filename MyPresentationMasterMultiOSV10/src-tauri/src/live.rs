//! Present Live / Present Online and the phone remote (show package).
//!
//! A small HTTP server on the LAN (tiny_http, one thread per request):
//!   GET  /              viewer page (live.html from the app's own assets)
//!   GET  /remote        remote-control page (remote.html) for a phone
//!   GET  /js/… /styles/… /assets/… /vendor/… /wasm/…   the app's assets (the pages reuse the slide renderer)
//!   GET  /deck?code=    the deck: JSON { doc, media: [{ id, mime, b64 }], title } (viewer passcode)
//!   GET  /poll?since=N&code=&pin=   long poll (≤ 20 s): { seq, events: [{ seq, kind, data }], state }
//!   POST /cmd?pin=      a remote command (JSON) → event `live-cmd` to the main window
//!   GET  /vote          audience voting page (vote.html, package online: live polls)
//!   GET  /vote/poll?since=N   long poll (≤ 20 s) for the current poll: { seq, poll } (no passcode)
//!   POST /vote/answer   { poll, voter, answer } → event `live-answer` to the main window
//! The page pushes the deck (`live_deck`, raw body) and every show state / ink change
//! (`live_event`). Viewers need the optional passcode; the remote needs the 4-digit pairing pin.
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::Read;
use std::net::{SocketAddr, UdpSocket};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct LiveState(Mutex<Option<LiveServer>>);

pub struct LiveServer {
    server: Arc<tiny_http::Server>,
    shared: Arc<Shared>,
    port: u16,
}

struct Shared {
    deck: Mutex<Vec<u8>>,
    events: Mutex<Events>,
    cv: Condvar,
    passcode: Mutex<String>,
    pin: String,
    viewers: Mutex<std::collections::HashMap<String, Instant>>,
}
#[derive(Default)]
struct Events {
    seq: u64,
    list: VecDeque<(u64, String, String)>, // (seq, kind, json)
    state: String,
    poll: String,  // package online: the poll the voters see (JSON, `null` when none)
    poll_seq: u64, // seq of the last poll event
}

/// The computer's LAN address (the route to the internet picks it; nothing is sent).
pub fn lan_ip() -> String {
    UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| {
            s.connect("8.8.8.8:80")?;
            s.local_addr()
        })
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".into())
}

fn pin4() -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos() as u64 ^ d.as_secs()).unwrap_or(1234);
    format!("{:04}", (n.wrapping_mul(2654435761) >> 7) % 10000)
}

fn query(url: &str) -> std::collections::HashMap<String, String> {
    let mut m = std::collections::HashMap::new();
    if let Some((_, q)) = url.split_once('?') {
        for kv in q.split('&') {
            let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
            m.insert(k.to_string(), urldecode(v));
        }
    }
    m
}
fn urldecode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn header(k: &str, v: &str) -> tiny_http::Header {
    tiny_http::Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}
fn send(req: tiny_http::Request, status: u16, mime: &str, body: Vec<u8>) {
    let resp = tiny_http::Response::from_data(body)
        .with_status_code(status)
        .with_header(header("Content-Type", mime))
        .with_header(header("Cache-Control", "no-store"))
        .with_header(header("Access-Control-Allow-Origin", "*"));
    let _ = req.respond(resp);
}

fn handle(mut req: tiny_http::Request, sh: Arc<Shared>, app: AppHandle) {
    let url = req.url().to_string();
    let path = url.split('?').next().unwrap_or("/").to_string();
    let q = query(&url);
    let code_ok = {
        let pass = sh.passcode.lock().unwrap();
        pass.is_empty() || q.get("code").map(|c| c == &*pass).unwrap_or(false)
    };
    let pin_ok = q.get("pin").map(|p| p == &sh.pin).unwrap_or(false);
    let method = req.method().clone();
    if method == tiny_http::Method::Options {
        let resp = tiny_http::Response::empty(204)
            .with_header(header("Access-Control-Allow-Origin", "*"))
            .with_header(header("Access-Control-Allow-Headers", "*"));
        let _ = req.respond(resp);
        return;
    }
    match (method, path.as_str()) {
        (tiny_http::Method::Get, "/") | (tiny_http::Method::Get, "/index.html") | (tiny_http::Method::Get, "/live.html") => asset(req, &app, "live.html"),
        (tiny_http::Method::Get, "/remote") | (tiny_http::Method::Get, "/remote.html") => asset(req, &app, "remote.html"),
        (tiny_http::Method::Get, "/deck") => {
            if !(code_ok || pin_ok) {
                return send(req, 401, "application/json", br#"{"error":"passcode"}"#.to_vec());
            }
            let deck = sh.deck.lock().unwrap().clone();
            if deck.is_empty() {
                send(req, 404, "application/json", br#"{"error":"no deck"}"#.to_vec())
            } else {
                send(req, 200, "application/json", deck)
            }
        }
        (tiny_http::Method::Get, "/poll") => {
            if !(code_ok || pin_ok) {
                return send(req, 401, "application/json", br#"{"error":"passcode"}"#.to_vec());
            }
            if let Some(id) = q.get("id") {
                if q.get("role").map(|r| r == "viewer").unwrap_or(false) {
                    sh.viewers.lock().unwrap().insert(id.clone(), Instant::now());
                }
            }
            let since: u64 = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let deadline = Instant::now() + Duration::from_secs(20);
            let mut ev = sh.events.lock().unwrap();
            while ev.seq <= since && Instant::now() < deadline {
                let left = deadline.saturating_duration_since(Instant::now());
                ev = sh.cv.wait_timeout(ev, left).unwrap().0;
            }
            let list: Vec<Value> = ev
                .list
                .iter()
                .filter(|(s, _, _)| *s > since)
                .map(|(s, k, d)| json!({ "seq": s, "kind": k, "data": serde_json::from_str::<Value>(d).unwrap_or(Value::Null) }))
                .collect();
            let body = json!({ "seq": ev.seq, "events": list, "state": serde_json::from_str::<Value>(&ev.state).unwrap_or(Value::Null) });
            drop(ev);
            send(req, 200, "application/json", body.to_string().into_bytes())
        }
        (tiny_http::Method::Post, "/cmd") => {
            if !pin_ok {
                return send(req, 403, "application/json", br#"{"error":"pin"}"#.to_vec());
            }
            let mut body = String::new();
            let _ = req.as_reader().take(64 * 1024).read_to_string(&mut body);
            match serde_json::from_str::<Value>(&body) {
                Ok(v) => {
                    let _ = app.emit_to("main", "live-cmd", v);
                    send(req, 200, "application/json", b"{}".to_vec())
                }
                Err(_) => send(req, 400, "application/json", br#"{"error":"json"}"#.to_vec()),
            }
        }
        // package online: the audience's voting page and its poll / answer endpoints (no passcode:
        // anybody who can see the QR code on the slide may answer)
        (tiny_http::Method::Get, "/vote") | (tiny_http::Method::Get, "/vote.html") => asset(req, &app, "vote.html"),
        (tiny_http::Method::Get, "/vote/poll") => {
            let since: u64 = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let deadline = Instant::now() + Duration::from_secs(20);
            let mut ev = sh.events.lock().unwrap();
            while ev.poll_seq <= since && Instant::now() < deadline {
                let left = deadline.saturating_duration_since(Instant::now());
                ev = sh.cv.wait_timeout(ev, left).unwrap().0;
            }
            let body = vote_poll_json(&ev);
            drop(ev);
            send(req, 200, "application/json", body.into_bytes())
        }
        (tiny_http::Method::Post, "/vote/answer") => {
            let mut body = String::new();
            let _ = req.as_reader().take(16 * 1024).read_to_string(&mut body);
            match parse_answer(&body) {
                Some(v) => {
                    let _ = app.emit_to("main", "live-answer", v);
                    send(req, 200, "application/json", b"{}".to_vec())
                }
                None => send(req, 400, "application/json", br#"{"error":"answer"}"#.to_vec()),
            }
        }
        // the app's own files (js, styles, assets, vendor, wasm …): the pages reuse the renderer
        (tiny_http::Method::Get, p) if !p.ends_with(".html") || p == "/live.html" || p == "/remote.html" => asset(req, &app, p.trim_start_matches('/')),
        _ => send(req, 404, "text/plain", b"not found".to_vec()),
    }
}

/// package online: `{ seq, poll }` for GET /vote/poll.
fn vote_poll_json(ev: &Events) -> String {
    json!({ "seq": ev.poll_seq, "poll": serde_json::from_str::<Value>(&ev.poll).unwrap_or(Value::Null) }).to_string()
}
/// package online: a voter's answer — a JSON object with a string `poll` and `voter` (≤ 80 chars).
fn parse_answer(body: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(body).ok()?;
    let ok = v.get("poll").and_then(|p| p.as_str()).map(|p| !p.is_empty() && p.len() <= 80).unwrap_or(false)
        && v.get("voter").and_then(|p| p.as_str()).map(|p| !p.is_empty() && p.len() <= 80).unwrap_or(false)
        && v.get("answer").is_some();
    if ok { Some(json!({ "poll": v["poll"], "voter": v["voter"], "answer": v["answer"] })) } else { None }
}

fn asset(req: tiny_http::Request, app: &AppHandle, path: &str) {
    if path.contains("..") {
        return send(req, 400, "text/plain", b"bad path".to_vec());
    }
    match app.asset_resolver().get(path.to_string()) {
        Some(a) => {
            let mime = if path.ends_with(".js") || path.ends_with(".mjs") { "text/javascript".to_string() } else { a.mime_type.clone() };
            send(req, 200, &mime, a.bytes)
        }
        None => send(req, 404, "text/plain", b"not found".to_vec()),
    }
}

fn info(srv: &LiveServer) -> Value {
    let ip = lan_ip();
    let pass = srv.shared.passcode.lock().unwrap().clone();
    let now = Instant::now();
    let viewers = srv.shared.viewers.lock().unwrap().values().filter(|t| now.duration_since(**t) < Duration::from_secs(45)).count();
    json!({
        "running": true, "ip": ip, "port": srv.port,
        "url": format!("http://{}:{}/{}", ip, srv.port, if pass.is_empty() { String::new() } else { format!("?code={}", pass) }),
        "remoteUrl": format!("http://{}:{}/remote?pin={}", ip, srv.port, srv.shared.pin),
        "pin": srv.shared.pin, "passcode": pass, "viewers": viewers,
    })
}

/// Start (or return) the server. `port` 0 / none tries 8730–8760.
#[tauri::command]
pub fn live_start(app: AppHandle, state: State<'_, LiveState>, passcode: Option<String>, port: Option<u16>) -> Result<Value, String> {
    let mut g = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(s) = g.as_ref() {
        *s.shared.passcode.lock().unwrap() = passcode.unwrap_or_default();
        return Ok(info(s));
    }
    let ports: Vec<u16> = match port {
        Some(p) if p > 0 => vec![p],
        _ => (8730..8761).collect(),
    };
    let mut server = None;
    let mut used = 0;
    for p in ports {
        if let Ok(s) = tiny_http::Server::http(SocketAddr::from(([0, 0, 0, 0], p))) {
            server = Some(s);
            used = p;
            break;
        }
    }
    let server = Arc::new(server.ok_or_else(|| crate::tr!("LAN 공개용 포트(8730–8760)를 열 수 없습니다.", "No free port (8730–8760) for presenting on the network."))?);
    let shared = Arc::new(Shared {
        deck: Mutex::new(Vec::new()),
        events: Mutex::new(Events::default()),
        cv: Condvar::new(),
        passcode: Mutex::new(passcode.unwrap_or_default()),
        pin: pin4(),
        viewers: Mutex::new(Default::default()),
    });
    let (srv2, sh2, app2) = (server.clone(), shared.clone(), app.clone());
    std::thread::spawn(move || {
        for req in srv2.incoming_requests() {
            let (sh, a) = (sh2.clone(), app2.clone());
            std::thread::spawn(move || handle(req, sh, a));
        }
    });
    let s = LiveServer { server, shared, port: used };
    let out = info(&s);
    *g = Some(s);
    Ok(out)
}

#[tauri::command]
pub fn live_stop(state: State<'_, LiveState>) -> Result<(), String> {
    if let Some(s) = state.0.lock().map_err(|e| e.to_string())?.take() {
        s.server.unblock();
        s.shared.cv.notify_all();
    }
    Ok(())
}

#[tauri::command]
pub fn live_info(state: State<'_, LiveState>) -> Result<Value, String> {
    Ok(state.0.lock().map_err(|e| e.to_string())?.as_ref().map(info).unwrap_or_else(|| json!({ "running": false })))
}

/// The deck for the viewers / remote (raw JSON body).
#[tauri::command]
pub fn live_deck(state: State<'_, LiveState>, request: Request<'_>) -> Result<(), String> {
    let g = state.0.lock().map_err(|e| e.to_string())?;
    let s = g.as_ref().ok_or("live: not running")?;
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(v) => v.to_string().into_bytes(),
    };
    *s.shared.deck.lock().unwrap() = bytes;
    push(&s.shared, "deck", "{}");
    Ok(())
}

fn push(sh: &Shared, kind: &str, data: &str) {
    let mut ev = sh.events.lock().unwrap();
    ev.seq += 1;
    let seq = ev.seq;
    if kind == "state" {
        ev.state = data.to_string();
    }
    if kind == "poll" {
        ev.poll = data.to_string();
        ev.poll_seq = seq;
    }
    ev.list.push_back((seq, kind.to_string(), data.to_string()));
    while ev.list.len() > 300 {
        ev.list.pop_front();
    }
    drop(ev);
    sh.cv.notify_all();
}

/// A show state / ink / end event for everybody who follows.
#[tauri::command]
pub fn live_event(state: State<'_, LiveState>, kind: String, json: String) -> Result<(), String> {
    let g = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(s) = g.as_ref() {
        push(&s.shared, &kind, &json);
    }
    Ok(())
}

/// Action Settings › Run program / Hyperlink to › Other file: open with the OS.
#[tauri::command]
pub fn show_open_path(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if path.trim().is_empty() {
        return Err(crate::tr!("열 파일이나 프로그램이 지정되지 않았습니다.", "No file or program was given."));
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn query_and_decode() {
        let q = query("/poll?since=3&code=a%20b&pin=0042");
        assert_eq!(q.get("since").unwrap(), "3");
        assert_eq!(q.get("code").unwrap(), "a b");
        assert_eq!(q.get("pin").unwrap(), "0042");
        assert_eq!(pin4().len(), 4);
    }
    #[test]
    fn events_ring_keeps_the_last_300() {
        let sh = Shared { deck: Mutex::new(vec![]), events: Mutex::new(Events::default()), cv: Condvar::new(), passcode: Mutex::new(String::new()), pin: "1234".into(), viewers: Mutex::new(Default::default()) };
        for i in 0..350 {
            push(&sh, if i % 2 == 0 { "state" } else { "ink" }, &format!("{{\"i\":{}}}", i));
        }
        let ev = sh.events.lock().unwrap();
        assert_eq!(ev.seq, 350);
        assert_eq!(ev.list.len(), 300);
        assert_eq!(ev.state, "{\"i\":348}");
    }
    #[test]
    fn vote_poll_and_answers() {
        let sh = Shared { deck: Mutex::new(vec![]), events: Mutex::new(Events::default()), cv: Condvar::new(), passcode: Mutex::new(String::new()), pin: "1234".into(), viewers: Mutex::new(Default::default()) };
        let v0: Value = serde_json::from_str(&vote_poll_json(&sh.events.lock().unwrap())).unwrap();
        assert!(v0["poll"].is_null() && v0["seq"] == 0);
        push(&sh, "state", "{}");
        push(&sh, "poll", r#"{"id":"e1","kind":"choice"}"#);
        push(&sh, "ink", "{}");
        let ev = sh.events.lock().unwrap();
        assert_eq!(ev.poll_seq, 2);
        let v: Value = serde_json::from_str(&vote_poll_json(&ev)).unwrap();
        assert_eq!(v["poll"]["id"], "e1");
        assert!(parse_answer(r#"{"poll":"e1","voter":"v1","answer":[0],"extra":1}"#).unwrap().get("extra").is_none());
        assert!(parse_answer(r#"{"poll":"","voter":"v1","answer":1}"#).is_none());
        assert!(parse_answer(r#"{"poll":"e1","answer":1}"#).is_none());
        assert!(parse_answer("not json").is_none());
    }
    #[test]
    fn lan_ip_is_an_address() {
        assert!(lan_ip().parse::<std::net::IpAddr>().is_ok());
    }
}
