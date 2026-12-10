//! The web port: the browser viewer (its page, and VNC over WebSocket), the browser admin console
//! (its pages, the JSON API and an event stream), over HTTP or HTTPS on the same port.

use crate::server::{Server, Shared};
use crate::session::{self, Origin};
use crate::transport::{websocket_accept, Conn, WsStream};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::Duration;

const T: Duration = Duration::from_secs(15);

struct Request {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                    out.push(v);
                    i += 2;
                } else {
                    out.push(b'%');
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn read_request(conn: &mut Conn) -> Option<Request> {
    loop {
        if let Some(end) = conn.buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&conn.buf[..end]).into_owned();
            conn.take(end + 4);
            let mut lines = head.split("\r\n");
            let first = lines.next()?;
            let mut parts = first.split_whitespace();
            let method = parts.next()?.to_string();
            let target = parts.next()?.to_string();
            let mut headers = HashMap::new();
            for line in lines {
                if let Some((k, v)) = line.split_once(':') {
                    headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
                }
            }
            let (path, q) = target.split_once('?').unwrap_or((&target, ""));
            let query = q.split('&').filter(|p| !p.is_empty()).map(|p| p.split_once('=').map(|(a, b)| (url_decode(a), url_decode(b))).unwrap_or((url_decode(p), String::new()))).collect();
            let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
            if len > 8 * 1024 * 1024 {
                return None;
            }
            conn.wait_for(len, T).ok()?;
            let body = conn.take(len);
            return Some(Request { method, path: url_decode(path), query, headers, body });
        }
        if conn.buf.len() > 64 * 1024 {
            return None;
        }
        conn.wait_for(conn.buf.len() + 1, T).ok()?;
    }
}

fn respond(conn: &mut Conn, status: &str, kind: &str, body: &[u8], extra: &str) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: SAMEORIGIN\r\nConnection: keep-alive\r\n{extra}\r\n",
        body.len()
    );
    let mut out = head.into_bytes();
    out.extend_from_slice(body);
    let _ = conn.send(&out);
}

fn json_reply(conn: &mut Conn, status: &str, value: Value) {
    respond(conn, status, "application/json; charset=utf-8", value.to_string().as_bytes(), "");
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        "woff2" => "font/woff2",
        "md" => "text/markdown; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// A file of the web pages: from the development folder, or built into the program.
pub fn web_file(shared: &Shared, path: &str) -> Option<Vec<u8>> {
    let path = path.trim_start_matches('/');
    if path.contains("..") {
        return None;
    }
    if path == "buildinfo.js" {
        if let Some(root) = &shared.web_root {
            if let Ok(b) = std::fs::read(root.join(path)) {
                return Some(b);
            }
        }
        return Some(format!("globalThis.__MYVNC_BUILD__ = {{ version: \"{}\", date: \"\", commit: \"\" }};\n", crate::server::VERSION).into_bytes());
    }
    if let Some(root) = &shared.web_root {
        return std::fs::read(root.join(path)).ok();
    }
    crate::webfiles::FILES.iter().find(|(p, _)| *p == path).map(|(_, b)| b.to_vec())
}

pub fn serve(shared: Arc<Shared>, stream: TcpStream, addr: SocketAddr) {
    let Ok(mut conn) = Conn::tcp(stream) else { return };
    let cfg = shared.cfg();
    if conn.wait_for(1, T).is_err() {
        return;
    }
    // TLS starts with a handshake record (0x16); plain HTTP with a letter.
    if conn.buf[0] == 0x16 {
        if !cfg.web_https || conn.upgrade_tls(shared.identity.tls.clone()).is_err() {
            return;
        }
    }
    let allowed = crate::acl::decide(&cfg.access_rules, &cfg.default_action, addr.ip()) != crate::acl::Decision::Deny;
    loop {
        let Some(req) = read_request(&mut conn) else { return };
        if !allowed {
            respond(&mut conn, "403 Forbidden", "text/plain", b"Access denied by the server's rules", "Connection: close\r\n");
            return;
        }
        let upgrade = req.headers.get("upgrade").map(|v| v.eq_ignore_ascii_case("websocket")).unwrap_or(false);
        if upgrade {
            if !shared.cfg().web_viewer {
                respond(&mut conn, "403 Forbidden", "text/plain", b"The web viewer is turned off", "");
                return;
            }
            let key = req.headers.get("sec-websocket-key").cloned().unwrap_or_default();
            let protocol = req.headers.get("sec-websocket-protocol").map(|p| if p.split(',').any(|x| x.trim() == "binary") { "Sec-WebSocket-Protocol: binary\r\n" } else { "" }).unwrap_or("");
            let head = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n{protocol}\r\n", websocket_accept(&key));
            if conn.send(head.as_bytes()).is_err() {
                return;
            }
            let encrypted = conn.encrypted;
            let port = shared.bound.lock().unwrap().http_port;
            let peer = conn.peer;
            let (inner, rest) = conn.into_parts();
            let mut ws = Conn::from_stream(Box::new(WsStream::new(inner, rest)), peer);
            ws.websocket = true;
            ws.encrypted = encrypted;
            session::run(shared, ws, Origin { via: "web".into(), port, part: None, reverse: false, force_view_only: false });
            return;
        }
        if req.path.starts_with("/api/") {
            if !api(&shared, &mut conn, &req) {
                return;
            }
            continue;
        }
        if req.method != "GET" && req.method != "HEAD" {
            respond(&mut conn, "405 Method Not Allowed", "text/plain", b"", "");
            continue;
        }
        let c = shared.cfg();
        let path = match req.path.as_str() {
            "/" => {
                if c.web_viewer {
                    "src/viewer/vnc.html".to_string()
                } else if c.web_admin {
                    respond(&mut conn, "302 Found", "text/plain", b"", "Location: /admin/\r\n");
                    continue;
                } else {
                    String::new()
                }
            }
            "/admin" | "/admin/" | "/admin/index.html" => {
                if c.web_admin {
                    "index.html".to_string()
                } else {
                    String::new()
                }
            }
            p => {
                let p = p.trim_start_matches("/admin").trim_start_matches('/').to_string();
                // The viewer's files are always there; the admin console's only when it is on.
                let viewer = p.starts_with("src/viewer/") || p.starts_with("assets/") || p == "buildinfo.js" || p == "favicon.ico";
                let admin = c.web_admin && (p.starts_with("src/") || p.starts_with("doc/"));
                if !(viewer || admin) {
                    String::new()
                } else if p == "favicon.ico" {
                    "assets/icon-256.png".to_string()
                } else {
                    p
                }
            }
        };
        match (!path.is_empty()).then(|| web_file(&shared, &path)).flatten() {
            Some(body) => respond(&mut conn, "200 OK", mime(&path), if req.method == "HEAD" { &[] } else { &body }, ""),
            None => respond(&mut conn, "404 Not Found", "text/plain; charset=utf-8", b"Not found", ""),
        }
    }
}

/// The admin API. Returns false when the connection is taken over (the event stream) or must close.
fn api(shared: &Arc<Shared>, conn: &mut Conn, req: &Request) -> bool {
    let cfg = shared.cfg();
    let cmd = req.path.trim_start_matches("/api/");
    if !cfg.web_admin {
        json_reply(conn, "403 Forbidden", json!({ "error": "admin.webDisabled" }));
        return true;
    }
    if cmd == "login" && !cfg.has_admin_password() {
        json_reply(conn, "403 Forbidden", json!({ "error": "admin.noPassword" }));
        return true;
    }
    if cmd == "login" {
        let args: Value = serde_json::from_slice(&req.body).unwrap_or(Value::Null);
        let password = args.get("password").and_then(|v| v.as_str()).unwrap_or("");
        let ip = conn.peer.ip();
        if shared.blocklist.lock().unwrap().is_blocked(ip) {
            json_reply(conn, "429 Too Many Requests", json!({ "error": "admin.blocked" }));
            return true;
        }
        if cfg.check_admin(password) {
            shared.blocklist.lock().unwrap().succeeded(ip);
            shared.events.info("log.adminLogin", json!({ "address": ip.to_string() }), format!("Admin console login from {ip}"));
            json_reply(conn, "200 OK", json!({ "token": shared.new_admin_token() }));
        } else {
            shared.blocklist.lock().unwrap().failed(ip, cfg.blacklist_threshold, cfg.blacklist_seconds);
            shared.events.warn("log.adminLoginFailed", json!({ "address": ip.to_string() }), format!("Admin console login from {ip} failed"));
            json_reply(conn, "401 Unauthorized", json!({ "error": "admin.wrongPassword" }));
        }
        return true;
    }
    let token = req.headers.get("x-admin-token").cloned().or_else(|| req.query.get("token").cloned()).unwrap_or_default();
    if !shared.check_admin_token(&token) {
        json_reply(conn, "401 Unauthorized", json!({ "error": "admin.loginNeeded" }));
        return true;
    }
    if cmd == "events" {
        let rx = shared.events.subscribe();
        let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n\r\n";
        if conn.send(head.as_bytes()).is_err() {
            return false;
        }
        loop {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(event) => {
                    let line = format!("data: {}\n\n", serde_json::to_string(&event).unwrap_or_default());
                    if conn.send(line.as_bytes()).is_err() {
                        return false;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if conn.send(b": keep-alive\n\n").is_err() {
                        return false;
                    }
                }
                Err(_) => return false,
            }
        }
    }
    let args: Value = if req.body.is_empty() { json!({}) } else { serde_json::from_slice(&req.body).unwrap_or(json!({})) };
    let server = Server { shared: shared.clone() };
    match crate::api::call(&server, cmd, args) {
        Ok(v) => json_reply(conn, "200 OK", json!({ "ok": v })),
        Err(e) => json_reply(conn, "400 Bad Request", json!({ "error": e })),
    }
    true
}
