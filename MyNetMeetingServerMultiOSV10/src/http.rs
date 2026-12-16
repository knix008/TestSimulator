//! The port's HTTP side: the WebSocket for clients (/ws), chat files (/files), the server's
//! information (/api/info), the admin console (/admin and /api/admin/*) and the browser client
//! (the client's web build, when the server was given --web-root).

use crate::config::now_ms;
use crate::conn::Conn;
use crate::hub::{FileEntry, Hub};
use crate::ws;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::net::TcpStream;
use std::sync::mpsc::channel;
use std::sync::Arc;
use std::time::{Duration, Instant};

include!(concat!(env!("OUT_DIR"), "/web_files.rs"));

const T: Duration = Duration::from_secs(15);

pub struct Request {
    pub method: String,
    pub path: String,
    pub query: HashMap<String, String>,
    pub headers: HashMap<String, String>,
}

pub fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => match u8::from_str_radix(&s[i + 1..i + 3], 16) {
                Ok(v) => {
                    out.push(v);
                    i += 2;
                }
                Err(_) => out.push(b'%'),
            },
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn read_head(conn: &mut Conn) -> Option<Request> {
    loop {
        if let Some(end) = conn.buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&conn.buf[..end]).into_owned();
            conn.take(end + 4);
            let mut lines = head.split("\r\n");
            let mut first = lines.next()?.split_whitespace();
            let method = first.next()?.to_string();
            let target = first.next()?.to_string();
            let headers = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
            let (path, q) = target.split_once('?').unwrap_or((&target, ""));
            let query = q.split('&').filter(|p| !p.is_empty()).map(|p| p.split_once('=').map(|(a, b)| (url_decode(a), url_decode(b))).unwrap_or((url_decode(p), String::new()))).collect();
            return Some(Request { method, path: url_decode(path), query, headers });
        }
        if conn.buf.len() > 64 * 1024 {
            return None;
        }
        conn.wait_for(conn.buf.len() + 1, T).ok()?;
    }
}

fn respond(conn: &mut Conn, status: &str, kind: &str, body: &[u8], extra: &str) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: keep-alive\r\n{extra}\r\n",
        body.len()
    );
    let mut out = head.into_bytes();
    out.extend_from_slice(body);
    let _ = conn.send(&out);
}

fn json_reply(conn: &mut Conn, status: &str, value: Value) {
    respond(conn, status, "application/json; charset=utf-8", value.to_string().as_bytes(), "Access-Control-Allow-Origin: *\r\n");
}

pub fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "webm" => "video/webm",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        "md" => "text/markdown; charset=utf-8",
        "woff2" => "font/woff2",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

pub fn serve(hub: Arc<Hub>, stream: TcpStream) {
    let Ok(mut conn) = Conn::tcp(stream) else { return };
    if conn.wait_for(1, T).is_err() {
        return;
    }
    // TURN over TCP starts with a STUN header (0x00); TLS with a handshake record (0x16); HTTP with a letter.
    if conn.buf[0] == 0x00 {
        let local = conn.local;
        return crate::turn::serve_tcp(hub, conn, local);
    }
    let secure = conn.buf[0] == 0x16;
    if secure {
        let tls = crate::tls_config();
        let Some(tls) = tls else { return };
        conn = match conn.upgrade_tls(tls) {
            Ok(c) => c,
            Err(_) => return,
        };
        // TURN over TLS (turns:) on the same port.
        if conn.wait_for(1, T).is_err() {
            return;
        }
        if conn.buf[0] == 0x00 {
            let local = conn.local;
            return crate::turn::serve_tcp(hub, conn, local);
        }
    }
    loop {
        let Some(req) = read_head(&mut conn) else { return };
        // A stopped server answers nothing more, also on connections kept open from before.
        if !hub.listening.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let upgrade = req.headers.get("upgrade").is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
        if upgrade && req.path == "/ws" {
            let key = req.headers.get("sec-websocket-key").cloned().unwrap_or_default();
            let head = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n", ws::accept_key(&key));
            if conn.send(head.as_bytes()).is_ok() {
                session(hub, conn);
            }
            return;
        }
        let len: usize = req.headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
        if req.method == "OPTIONS" {
            respond(&mut conn, "204 No Content", "text/plain", b"", "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Meet-Token, X-File-Name, X-Team-Channel, X-Admin-Token, Authorization\r\nAccess-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE\r\n");
            continue;
        }
        if req.method == "POST" && req.path == "/files" {
            if !upload(&hub, &mut conn, &req, len) {
                return;
            }
            continue;
        }
        if req.method == "POST" && req.path == "/clips" {
            if !clip_upload(&hub, &mut conn, &req, len) {
                return;
            }
            continue;
        }
        if req.method == "POST" && req.path.starts_with("/media/") {
            if !media_piece(&hub, &mut conn, &req, len) {
                return;
            }
            continue;
        }
        // Other bodies are small (JSON): read them whole.
        if len > 1024 * 1024 || conn.wait_for(len, T).is_err() {
            return;
        }
        let body = conn.take(len);
        if req.path == "/api/info" {
            let cfg = hub.cfg();
            json_reply(&mut conn, "200 OK", json!({ "t": "here", "name": cfg.name, "port": cfg.port, "version": crate::hub::VERSION, "protocol": crate::hub::PROTOCOL, "fingerprint": hub.fingerprint(), "tls": true, "stun": cfg.stun }));
            continue;
        }
        if req.path.starts_with("/api/v1/") || req.path == "/api/v1" {
            let auth = req.headers.get("authorization").cloned().unwrap_or_default();
            let a = crate::api::handle(&hub, &req.method, &req.path, &req.query, &auth, &body);
            let status = match a.status {
                200 => "200 OK",
                201 => "201 Created",
                400 => "400 Bad Request",
                401 => "401 Unauthorized",
                403 => "403 Forbidden",
                404 => "404 Not Found",
                409 => "409 Conflict",
                _ => "500 Internal Server Error",
            };
            json_reply(&mut conn, status, a.body);
            continue;
        }
        if req.path.starts_with("/scim/v2/") {
            let auth = req.headers.get("authorization").cloned().unwrap_or_default();
            let a = crate::scim::handle(&hub, &req.method, &req.path, &req.query, &auth, &body);
            let status = match a.status {
                200 => "200 OK",
                201 => "201 Created",
                204 => "204 No Content",
                400 => "400 Bad Request",
                401 => "401 Unauthorized",
                404 => "404 Not Found",
                405 => "405 Method Not Allowed",
                409 => "409 Conflict",
                _ => "500 Internal Server Error",
            };
            let text = if a.status == 204 { String::new() } else { a.body.to_string() };
            respond(&mut conn, status, "application/scim+json; charset=utf-8", text.as_bytes(), "Cache-Control: no-store\r\n");
            continue;
        }
        if req.method == "POST" && req.path == "/api/cluster/state" {
            let (code, text) = crate::cluster::handle(&hub, &req.headers, &body);
            let status = match code {
                200 => "200 OK",
                403 => "403 Forbidden",
                404 => "404 Not Found",
                _ => "400 Bad Request",
            };
            respond(&mut conn, status, "application/json; charset=utf-8", text.as_bytes(), "");
            continue;
        }
        if let Some(cmd) = req.path.strip_prefix("/api/admin/") {
            if !admin(&hub, &mut conn, &req, cmd, &body) {
                return;
            }
            continue;
        }
        if req.method == "POST" && req.path == "/sso/saml/acs" {
            // The SAML provider posts the browser back with a form (SAMLResponse, RelayState).
            let form: HashMap<String, String> = String::from_utf8_lossy(&body).split('&').filter_map(|p| p.split_once('=')).map(|(a, b)| (url_decode(a), url_decode(b))).collect();
            let f = |k: &str| form.get(k).cloned().unwrap_or_default();
            let result = hub.sso.saml_callback(&hub.cfg(), &f("RelayState"), &f("SAMLResponse"));
            sso_result(&hub, &mut conn, result);
            continue;
        }
        if req.method != "GET" && req.method != "HEAD" {
            respond(&mut conn, "405 Method Not Allowed", "text/plain", b"", "");
            continue;
        }
        if let Some(id) = req.path.strip_prefix("/files/") {
            download(&hub, &mut conn, &req, id);
            continue;
        }
        if let Some(id) = req.path.strip_prefix("/clips/") {
            if !clip_file(&hub, &mut conn, &req, id) {
                return;
            }
            continue;
        }
        if let Some(id) = req.path.strip_prefix("/clip/") {
            clip_page(&hub, &mut conn, &req, id);
            continue;
        }
        if let Some(rest) = req.path.strip_prefix("/live/") {
            if !live(&hub, &mut conn, &req, rest) {
                return;
            }
            continue;
        }
        if req.path == "/sso/saml/metadata" {
            let host = req.headers.get("host").cloned().unwrap_or_else(|| format!("localhost:{}", hub.cfg().port));
            let base = format!("{}://{host}", if secure { "https" } else { "http" });
            respond(&mut conn, "200 OK", "application/samlmetadata+xml; charset=utf-8", crate::saml::metadata(&hub.cfg(), &base).as_bytes(), "");
            continue;
        }
        if req.path == "/sso/start" || req.path == "/sso/callback" {
            sso_page(&hub, &mut conn, &req, secure);
            continue;
        }
        if let Some(key) = req.path.strip_prefix("/calendar/").and_then(|k| k.strip_suffix(".ics")) {
            // The join links point where the calendar program reached this server.
            let host = req.headers.get("host").cloned().unwrap_or_else(|| format!("localhost:{}", hub.cfg().port));
            match hub.calendar_feed(key, &format!("https://{host}")) {
                Some(text) => respond(&mut conn, "200 OK", "text/calendar; charset=utf-8", if req.method == "HEAD" { b"" } else { text.as_bytes() }, "Cache-Control: no-cache\r\n"),
                None => respond(&mut conn, "404 Not Found", "text/plain", b"Not found", ""),
            }
            continue;
        }
        if let Some(id) = req.path.strip_prefix("/recordings/") {
            if !recording(&hub, &mut conn, &req, id) {
                return;
            }
            continue;
        }
        if req.path == "/admin" {
            respond(&mut conn, "302 Found", "text/plain", b"", "Location: /admin/\r\n");
            continue;
        }
        if let Some(file) = req.path.strip_prefix("/pages/") {
            embedded(&mut conn, &req, PAGE_FILES, file);
            continue;
        }
        if let Some(file) = req.path.strip_prefix("/admin/") {
            embedded(&mut conn, &req, CONSOLE_FILES, if file.is_empty() { "index.html" } else { file });
            continue;
        }
        static_file(&hub, &mut conn, &req);
    }
}

/// Single sign-on in the browser (sso.rs): /sso/start goes on to the provider; /sso/callback is
/// where it comes back, and says whether the sign-in worked (the app learns it with `ssoPoll`).
fn sso_page(hub: &Hub, conn: &mut Conn, req: &Request, secure: bool) {
    let cfg = hub.cfg();
    let q = |k: &str| req.query.get(k).cloned().unwrap_or_default();
    if req.path == "/sso/start" {
        let host = req.headers.get("host").cloned().unwrap_or_else(|| format!("localhost:{}", cfg.port));
        let redirect = format!("{}://{host}/sso/callback", if secure { "https" } else { "http" });
        match hub.sso.start(&cfg, &q("state"), &redirect) {
            Ok(url) => respond(conn, "302 Found", "text/plain", b"", &format!("Location: {url}\r\nCache-Control: no-store\r\n")),
            Err(e) => sso_answer(&cfg, conn, false, &e),
        }
        return;
    }
    sso_result(hub, conn, hub.sso.callback(&cfg, &q("state"), &q("code"), &q("error")));
}

/// The page that ends a sign-in in the browser, and the log line.
fn sso_result(hub: &Hub, conn: &mut Conn, result: Result<crate::sso::Identity, String>) {
    let cfg = hub.cfg();
    match result {
        Ok(who) => {
            hub.log.info(format!("Single sign-on: {} ({})", who.name, who.email));
            sso_answer(&cfg, conn, true, &format!("{} — {}. Go back to the app · 앱으로 돌아가세요.", who.name, who.email));
        }
        Err(e) => {
            hub.log.warn(format!("Single sign-on failed: {e}"));
            sso_answer(&cfg, conn, false, &e);
        }
    }
}

fn sso_answer(cfg: &crate::config::Config, conn: &mut Conn, ok: bool, text: &str) {
    let page = |conn: &mut Conn, ok: bool, text: &str| {
        let body = format!(
            "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{name}</title><style>body{{font:15px system-ui,sans-serif;background:#f4f6fa;color:#1d2433;display:grid;place-items:center;height:100vh;margin:0}}main{{background:#fff;padding:28px 34px;border-radius:14px;box-shadow:0 8px 30px #0002;max-width:420px;text-align:center}}b{{font-size:18px;color:{color}}}</style></head><body><main data-sso=\"{state}\"><b>{title}</b><p>{text}</p></main><script>{close}</script></body></html>",
            name = html(&cfg.name),
            color = if ok { "#1f8f4e" } else { "#c0392b" },
            state = if ok { "ok" } else { "error" },
            title = if ok { "Signed in · 로그인했습니다" } else { "Not signed in · 로그인하지 못했습니다" },
            text = html(text),
            close = if ok { "setTimeout(()=>window.close(),1500)" } else { "" },
        );
        respond(conn, if ok { "200 OK" } else { "400 Bad Request" }, "text/html; charset=utf-8", body.as_bytes(), "Cache-Control: no-store\r\n");
    };
    page(conn, ok, text);
}

/// A file built into the program (build.rs): the pages at /pages/, the admin console at /admin/.
fn embedded(conn: &mut Conn, req: &Request, files: &[(&str, &[u8])], file: &str) {
    match files.iter().find(|(n, _)| *n == file) {
        Some((name, bytes)) => respond(conn, "200 OK", mime(name), if req.method == "HEAD" { &[] } else { bytes }, ""),
        None => respond(conn, "404 Not Found", "text/plain", b"Not found", ""),
    }
}

/// The browser client: files of the client's web build (--web-root); otherwise a short page that says
/// how to join with the app.
fn static_file(hub: &Hub, conn: &mut Conn, req: &Request) {
    let rel = req.path.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel.contains("..") || rel.contains('\\') || rel.contains(':') {
        return respond(conn, "404 Not Found", "text/plain", b"Not found", "");
    }
    if let Some(root) = hub.web_root() {
        if let Ok(bytes) = std::fs::read(root.join(rel)) {
            // The browser client is a secure-context page (camera, microphone): over HTTPS only.
            return respond(conn, "200 OK", mime(rel), if req.method == "HEAD" { &[] } else { &bytes }, "");
        }
    }
    if rel == "index.html" {
        let cfg = hub.cfg();
        let page = PAGE_FILES.iter().find(|(n, _)| *n == "join.html").map(|(_, b)| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
        let page = page.replace("{{NAME}}", &html(&cfg.name)).replace("{{FP}}", &hub.fingerprint()).replace("{{PORT}}", &cfg.port.to_string());
        return respond(conn, "200 OK", "text/html; charset=utf-8", page.as_bytes(), "");
    }
    respond(conn, "404 Not Found", "text/plain", b"Not found", "");
}

fn html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

// ───────── a client's WebSocket

fn session(hub: Arc<Hub>, mut conn: Conn) {
    let (tx, rx) = channel::<String>();
    let id = hub.connect(conn.peer.ip().to_string(), tx);
    let mut partial = None;
    let mut last = Instant::now();
    let mut pinged = false;
    'run: loop {
        match conn.fill() {
            Ok(true) => {
                last = Instant::now();
                pinged = false;
                let mut buf = std::mem::take(&mut conn.buf);
                let parsed = ws::parse(&mut buf, &mut partial);
                conn.buf = buf;
                match parsed {
                    Ok(messages) => {
                        for m in messages {
                            match m {
                                ws::Message::Text(t) => hub.message(id, &t),
                                ws::Message::Ping(p) => {
                                    if conn.send(&ws::frame(0xA, &p)).is_err() {
                                        break 'run;
                                    }
                                }
                                ws::Message::Close => {
                                    let _ = conn.send(&ws::frame(0x8, &[]));
                                    break 'run;
                                }
                                ws::Message::Binary(_) => {}
                            }
                        }
                    }
                    Err(_) => break,
                }
            }
            Ok(false) => {}
            Err(_) => break,
        }
        // What others said, in order.
        let mut out = Vec::new();
        for text in rx.try_iter() {
            if text == crate::hub::CLOSE {
                out.extend_from_slice(&ws::frame(0x8, &[]));
                let _ = conn.send(&out);
                break 'run;
            }
            out.extend_from_slice(&ws::text(&text));
            if out.len() > 256 * 1024 {
                break;
            }
        }
        if !out.is_empty() && conn.send(&out).is_err() {
            break;
        }
        // A quiet client is asked once; one that stays quiet is gone.
        let quiet = last.elapsed();
        if quiet > Duration::from_secs(30) && !pinged {
            pinged = true;
            if conn.send(&ws::frame(0x9, b"p")).is_err() {
                break;
            }
        }
        if quiet > Duration::from_secs(75) {
            break;
        }
    }
    hub.disconnect(id);
}

// ───────── chat files

fn token_of(req: &Request) -> String {
    req.headers.get("x-meet-token").cloned().or_else(|| req.query.get("token").cloned()).unwrap_or_default()
}

/// POST /files: the body is the file (streamed to disk); X-File-Name is its name (URL-encoded).
fn upload(hub: &Hub, conn: &mut Conn, req: &Request, len: usize) -> bool {
    let cfg = hub.cfg();
    // For a team channel (X-Team-Channel), otherwise for the meeting the window is in.
    let channel: u64 = req.headers.get("x-team-channel").and_then(|c| c.parse().ok()).unwrap_or(0);
    let team = if channel != 0 { hub.team_writer(&token_of(req), channel) } else { None };
    if channel != 0 && team.is_none() {
        json_reply(conn, "403 Forbidden", json!({ "error": "team.notMember" }));
        return false;
    }
    let (client, meeting) = match hub.by_token(&token_of(req)) {
        Some((c, _)) if team.is_some() => (c, String::new()),
        Some((c, Some(m))) => (c, m),
        _ => {
            json_reply(conn, "403 Forbidden", json!({ "error": "files.notInMeeting" }));
            return false;
        }
    };
    if hub.meeting_e2ee(&meeting) {
        json_reply(conn, "403 Forbidden", json!({ "error": "files.e2ee" }));
        return false;
    }
    if len as u64 > cfg.max_file_mb * 1_048_576 {
        json_reply(conn, "413 Payload Too Large", json!({ "error": "files.tooLarge", "max": cfg.max_file_mb }));
        return false;
    }
    let name: String = url_decode(req.headers.get("x-file-name").map(String::as_str).unwrap_or("file")).chars().filter(|c| !"/\\:*?\"<>|".contains(*c) && !c.is_control()).take(200).collect();
    let name = if name.trim().is_empty() { "file".to_string() } else { name };
    let id = crate::config::new_salt();
    let dir = hub.data_dir.join(if team.is_some() { "teamfiles" } else { "files" });
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(&id);
    if !receive(conn, &path, len) {
        return false;
    }
    if let Some(key) = team {
        hub.state.lock().unwrap().team_uploads.insert(id.clone(), (key, channel, crate::teamchat::TeamFile { id: id.clone(), name: name.clone(), size: len as u64 }));
        json_reply(conn, "200 OK", json!({ "id": id, "name": name, "size": len }));
        return true;
    }
    hub.state.lock().unwrap().files.insert(id.clone(), FileEntry { meeting, name: name.clone(), size: len as u64, path, at: now_ms(), from: client });
    json_reply(conn, "200 OK", json!({ "id": id, "name": name, "size": len }));
    true
}

/// A request's body into a file. False: it did not come whole (the file is gone, the connection ends).
fn receive(conn: &mut Conn, path: &std::path::Path, len: usize) -> bool {
    let Ok(mut file) = std::fs::File::create(path) else {
        json_reply(conn, "500 Internal Server Error", json!({ "error": "files.disk" }));
        return false;
    };
    let mut done = 0usize;
    let deadline_each = Duration::from_secs(30);
    let mut last = Instant::now();
    while done < len {
        if conn.buf.is_empty() {
            match conn.fill() {
                Ok(true) => last = Instant::now(),
                Ok(false) if last.elapsed() < deadline_each => continue,
                _ => {
                    drop(file);
                    let _ = std::fs::remove_file(path);
                    return false;
                }
            }
        }
        let n = conn.buf.len().min(len - done);
        let chunk = conn.take(n);
        if file.write_all(&chunk).is_err() {
            drop(file);
            let _ = std::fs::remove_file(path);
            json_reply(conn, "500 Internal Server Error", json!({ "error": "files.disk" }));
            return false;
        }
        done += n;
    }
    true
}

// ───────── clips (clips.rs)

/// POST /clips?title=…: the body is the film as the recorder made it (WebM).
fn clip_upload(hub: &Hub, conn: &mut Conn, req: &Request, len: usize) -> bool {
    let owner = match hub.clip_may(&token_of(req), len as u64) {
        Ok(x) => x,
        Err(e) => {
            json_reply(conn, "403 Forbidden", json!({ "error": e }));
            return false;
        }
    };
    let id = crate::media::new_id();
    let _ = std::fs::create_dir_all(hub.data_dir.join("clips"));
    let (part, film) = (hub.clip_file(&id, "part"), hub.clip_file(&id, "webm"));
    if !receive(conn, &part, len) {
        return false;
    }
    let made = crate::clips::tidy(&part, &film);
    let _ = std::fs::remove_file(&part);
    match made {
        Ok(ms) => {
            let bytes = std::fs::metadata(&film).map(|m| m.len()).unwrap_or(0);
            let title = req.query.get("title").map_or("", String::as_str);
            let view = hub.clip_add(&owner, &id, title, bytes, ms);
            json_reply(conn, "200 OK", view);
        }
        Err(e) => {
            let _ = std::fs::remove_file(&film);
            json_reply(conn, "400 Bad Request", json!({ "error": e }));
        }
    }
    true
}

/// /clips/<id>: the film (a part of it when a Range asks), /clips/<id>.jpg its picture; by the
/// window's token or the link's key. `download`: to save it.
fn clip_file(hub: &Hub, conn: &mut Conn, req: &Request, id: &str) -> bool {
    let (id, picture) = id.strip_suffix(".jpg").map_or((id, false), |x| (x, true));
    let Some(c) = hub.clip_for(id, &token_of(req), req.query.get("key").map_or("", String::as_str)) else {
        respond(conn, "404 Not Found", "text/plain", b"Not found", "");
        return true;
    };
    if picture {
        match std::fs::read(hub.clip_file(id, "jpg")) {
            Ok(bytes) => respond(conn, "200 OK", "image/jpeg", if req.method == "HEAD" { &[] } else { &bytes }, ""),
            Err(_) => respond(conn, "404 Not Found", "text/plain", b"Not found", ""),
        }
        return true;
    }
    let extra = if req.query.contains_key("download") {
        let name: String = format!("{}.webm", c.title).bytes().map(|b| if b.is_ascii_alphanumeric() || b".-_".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
        format!("Content-Disposition: attachment; filename=\"clip.webm\"; filename*=UTF-8''{name}\r\n")
    } else {
        String::new()
    };
    send_range(conn, req, &hub.clip_file(id, "webm"), "video/webm", &extra)
}

/// The bytes a Range header asks for (first, last) of a file so long; None: not satisfiable.
fn range_of(text: &str, size: u64) -> Option<(u64, u64)> {
    let end = size.checked_sub(1)?;
    let (from, to) = text.strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let (first, last) = if from.is_empty() {
        (size.saturating_sub(to.parse().ok().filter(|n| *n > 0)?), end)
    } else {
        (from.parse().ok()?, if to.is_empty() { end } else { to.parse::<u64>().ok()?.min(end) })
    };
    (first <= last).then_some((first, last))
}

/// A file as a player wants it: whole, or the part it asks for. False: the connection broke.
fn send_range(conn: &mut Conn, req: &Request, path: &std::path::Path, kind: &str, extra: &str) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut f) = std::fs::File::open(path) else {
        respond(conn, "404 Not Found", "text/plain", b"Not found", "");
        return true;
    };
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    let (status, first, len, part) = match req.headers.get("range").map(|r| range_of(r, size)) {
        None => ("200 OK", 0, size, String::new()),
        Some(Some((a, b))) => ("206 Partial Content", a, b - a + 1, format!("Content-Range: bytes {a}-{b}/{size}\r\n")),
        Some(None) => {
            respond(conn, "416 Range Not Satisfiable", "text/plain", b"", &format!("Content-Range: bytes */{size}\r\n"));
            return true;
        }
    };
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {len}\r\nAccept-Ranges: bytes\r\n{part}Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: keep-alive\r\n{extra}\r\n");
    if conn.send(head.as_bytes()).is_err() {
        return false;
    }
    if req.method == "HEAD" {
        return true;
    }
    if f.seek(SeekFrom::Start(first)).is_err() {
        return false;
    }
    let mut chunk = vec![0u8; 256 * 1024];
    let mut left = len;
    while left > 0 {
        let want = (chunk.len() as u64).min(left) as usize;
        match f.read(&mut chunk[..want]) {
            Ok(n) if n > 0 => {
                if conn.send(&chunk[..n]).is_err() {
                    return false;
                }
                left -= n as u64;
            }
            _ => return false,
        }
    }
    true
}

/// /clip/<id>?k=…: the page a clip's link opens, in any browser.
fn clip_page(hub: &Hub, conn: &mut Conn, req: &Request, id: &str) {
    let key = req.query.get("k").cloned().unwrap_or_default();
    let Some(c) = hub.clip_for(id, "", &key) else {
        let gone = "<!doctype html><meta charset=\"utf-8\"><title>404</title><p>이 클립이 없거나 더 이상 공유되지 않습니다. · This clip is gone or no longer shared.</p>";
        return respond(conn, "404 Not Found", "text/html; charset=utf-8", gone.as_bytes(), "");
    };
    let page = PAGE_FILES.iter().find(|(n, _)| *n == "clip.html").map(|(_, b)| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
    let poster = if c.poster { format!("poster=\"/clips/{}.jpg?key={}\"", c.id, c.key) } else { String::new() };
    let page = page.replace("{{ID}}", &c.id).replace("{{KEY}}", &c.key).replace("{{POSTER}}", &poster);
    let page = page.replace("{{SERVER}}", &html(&hub.cfg().name)).replace("{{BY}}", &html(&c.owner_name)).replace("{{TITLE}}", &html(&c.title));
    if req.method == "GET" {
        hub.clip_seen(&c.id);
    }
    respond(conn, "200 OK", "text/html; charset=utf-8", page.as_bytes(), "Referrer-Policy: no-referrer\r\n");
}

fn download(hub: &Hub, conn: &mut Conn, req: &Request, id: &str) {
    if let Some((name, path)) = hub.team_file(&token_of(req), id) {
        return send_file(conn, req, &name, &path);
    }
    let who = hub.by_token(&token_of(req));
    let entry = {
        let st = hub.state.lock().unwrap();
        st.files.get(id).map(|f| (f.meeting.clone(), f.name.clone(), f.path.clone(), f.from))
    };
    let Some((meeting, name, path, _from)) = entry else { return respond(conn, "404 Not Found", "text/plain", b"Not found", "") };
    if who.and_then(|(_, m)| m) != Some(meeting) {
        return respond(conn, "403 Forbidden", "text/plain", b"Only people in the meeting may download its files", "");
    }
    send_file(conn, req, &name, &path);
}

/// A chat file as a download under its own name.
fn send_file(conn: &mut Conn, req: &Request, name: &str, path: &std::path::Path) {
    let Ok(bytes) = std::fs::read(path) else { return respond(conn, "404 Not Found", "text/plain", b"Not found", "") };
    let ascii: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || ".-_ ".contains(c) { c } else { '_' }).collect();
    let encoded: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || b".-_".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    let extra = format!("Content-Disposition: attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}\r\nAccess-Control-Allow-Origin: *\r\n");
    respond(conn, "200 OK", "application/octet-stream", if req.method == "HEAD" { &[] } else { &bytes }, &extra);
}

// ───────── the admin console's API

fn admin(hub: &Arc<Hub>, conn: &mut Conn, req: &Request, cmd: &str, body: &[u8]) -> bool {
    let args: Value = serde_json::from_slice(body).unwrap_or(json!({}));
    let cfg = hub.cfg();
    if cmd == "login" {
        if cfg.admin_hash.is_empty() {
            json_reply(conn, "403 Forbidden", json!({ "error": "admin.noPassword" }));
            return true;
        }
        // A wrong ID or password costs a second (guessing is slow).
        let user = args.get("user").and_then(|p| p.as_str()).unwrap_or("");
        if !cfg.check_admin_login(user, args.get("password").and_then(|p| p.as_str()).unwrap_or("")) {
            std::thread::sleep(Duration::from_secs(1));
            hub.log.warn(format!("Admin console: wrong ID or password from {}", conn.peer.ip()));
            json_reply(conn, "401 Unauthorized", json!({ "error": "admin.wrongPassword" }));
            return true;
        }
        if let Err(e) = crate::admin::second_step(hub, args.get("code").and_then(|c| c.as_str()).unwrap_or("")) {
            if e != "admin.codeNeeded" {
                hub.log.warn(format!("Admin console: wrong code from {}", conn.peer.ip()));
            }
            json_reply(conn, "401 Unauthorized", json!({ "error": e }));
            return true;
        }
        let token = format!("{}{}", crate::config::new_salt(), crate::config::new_salt());
        hub.state.lock().unwrap().admin_tokens.push((token.clone(), now_ms()));
        hub.log.info(format!("Admin console login from {}", conn.peer.ip()));
        json_reply(conn, "200 OK", json!({ "token": token }));
        return true;
    }
    let token = req.headers.get("x-admin-token").cloned().or_else(|| req.query.get("token").cloned()).unwrap_or_default();
    let ok = !token.is_empty() && hub.state.lock().unwrap().admin_tokens.iter().any(|(t, _)| crate::config::same(t, &token));
    if !ok {
        json_reply(conn, "401 Unauthorized", json!({ "error": "admin.loginNeeded" }));
        return true;
    }
    let result = crate::admin::call(hub, cmd, &args, &format!("Admin console ({})", conn.peer.ip()));
    match result {
        Ok(v) => json_reply(conn, "200 OK", json!({ "ok": v })),
        Err(e) => json_reply(conn, "400 Bad Request", json!({ "error": e })),
    }
    true
}

// ───────── cloud recordings, the live page, live streams

/// POST /media/<sid>: the next piece of a recording the meeting's window makes.
fn media_piece(hub: &Hub, conn: &mut Conn, req: &Request, len: usize) -> bool {
    let sid = req.path.trim_start_matches("/media/").to_string();
    let who = hub.by_token(&token_of(req)).map(|(id, _)| id);
    let owner = hub.media.lock().unwrap().sessions.get(&sid).map(|x| x.owner);
    if owner.is_none() || owner != who {
        json_reply(conn, "403 Forbidden", json!({ "error": "media.gone" }));
        return false;
    }
    if len > 64 * 1024 * 1024 || conn.wait_for(len, Duration::from_secs(60)).is_err() {
        return false;
    }
    let body = conn.take(len);
    let r = hub.media.lock().unwrap().piece(&sid, &body);
    match r {
        Ok(()) => json_reply(conn, "200 OK", json!({ "ok": true })),
        Err(e) => {
            hub.log.warn(format!("Media {sid}: {e}"));
            json_reply(conn, "500 Internal Server Error", json!({ "error": e }));
        }
    }
    true
}

/// /live/<code>: the page; /live/<code>/info: is it on, what it plays; /live/<code>/stream: the stream.
fn live(hub: &Hub, conn: &mut Conn, req: &Request, rest: &str) -> bool {
    let (code, what) = rest.split_once('/').unwrap_or((rest, ""));
    let code = crate::model::normalize_code(code).unwrap_or_default();
    let key = req.query.get("k").cloned().unwrap_or_default();
    match what {
        "" => {
            let page = PAGE_FILES.iter().find(|(n, _)| *n == "live.html").map(|(_, b)| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
            let title = hub.media.lock().unwrap().feeds.get(&code).map(|f| f.title.clone()).unwrap_or_default();
            let page = page.replace("{{TITLE}}", &html(&title)).replace("{{CODE}}", &code).replace("{{SERVER}}", &html(&hub.cfg().name));
            respond(conn, "200 OK", "text/html; charset=utf-8", page.as_bytes(), "");
            true
        }
        "info" => {
            let media = hub.media.lock().unwrap();
            let info = media.feeds.get(&code).filter(|f| crate::config::same(&f.key, &key)).map(|f| json!({ "on": f.on && !f.head.is_empty(), "title": f.title, "mime": f.mime, "viewers": f.viewers.len() }));
            drop(media);
            match info {
                Some(v) => json_reply(conn, "200 OK", v),
                None => json_reply(conn, "404 Not Found", json!({ "error": "live.notFound" })),
            }
            true
        }
        "stream" => {
            let watch = hub.media.lock().unwrap().watch(&code, &key);
            let Some((first, rx)) = watch else {
                json_reply(conn, "404 Not Found", json!({ "error": "live.notFound" }));
                return true;
            };
            hub.log.info(format!("Live viewer of {code} from {}", conn.peer.ip()));
            // No length: the stream lasts until the live stream ends (then the connection closes).
            let head = "HTTP/1.1 200 OK\r\nContent-Type: video/webm\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            if conn.send(head.as_bytes()).is_err() || conn.send(&first).is_err() {
                return false;
            }
            loop {
                match rx.recv_timeout(Duration::from_secs(20)) {
                    Ok(bytes) => {
                        let mut out = bytes;
                        while let Ok(more) = rx.try_recv() {
                            out.extend_from_slice(&more);
                        }
                        if conn.send(&out).is_err() {
                            return false;
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(_) => return false,
                }
            }
        }
        _ => {
            respond(conn, "404 Not Found", "text/plain", b"Not found", "");
            true
        }
    }
}

/// /recordings/<id>?key=…: a cloud recording; with .txt its chat and captions, with .srt or .vtt its
/// captions, with .chapters.vtt or .chapters.txt its chapters.
fn recording(hub: &Hub, conn: &mut Conn, req: &Request, id: &str) -> bool {
    let (id, ending) = id.split_once('.').unwrap_or((id, ""));
    let text = ending == "txt";
    let key = req.query.get("key").cloned().unwrap_or_default();
    let found = {
        let media = hub.media.lock().unwrap();
        media.recordings.iter().find(|r| r.id == id && crate::config::same(&r.key, &key)).map(|r| (r.clone(), media.dir.clone()))
    };
    let Some((r, dir)) = found else {
        respond(conn, "404 Not Found", "text/plain", b"Not found", "");
        return true;
    };
    if r.ended_at == 0 && r.server {
        // The server is still recording (or packing): nothing to download yet.
        respond(conn, "409 Conflict", "text/plain", b"The recording is not finished yet", "");
        return true;
    }
    if !text && !ending.is_empty() {
        let body = crate::cues::Cues::load(&crate::cues::path_of(&dir, &r.file)).and_then(|c| c.file(ending));
        let Some(body) = body else {
            respond(conn, "404 Not Found", "text/plain", b"Not found", "");
            return true;
        };
        let stem = r.file.rsplit_once('.').map(|(a, _)| a).unwrap_or(&r.file);
        let kind = if ending.ends_with("vtt") { "text/vtt; charset=utf-8" } else { "text/plain; charset=utf-8" };
        respond(conn, "200 OK", kind, if req.method == "HEAD" { b"" } else { body.as_bytes() }, &format!("Content-Disposition: attachment; filename=\"{stem}.{ending}\"\r\nAccess-Control-Allow-Origin: *\r\n"));
        return true;
    }
    let file = if text { crate::media::text_name(&r.file) } else { r.file.clone() };
    let path = dir.join(&file);
    let Ok(mut f) = std::fs::File::open(&path) else {
        respond(conn, "404 Not Found", "text/plain", b"Not found", "");
        return true;
    };
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    let kind = if text { "text/plain; charset=utf-8" } else if file.ends_with(".zip") { "application/zip" } else { "video/webm" };
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {size}\r\nContent-Disposition: attachment; filename=\"{file}\"\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n\r\n"
    );
    if conn.send(head.as_bytes()).is_err() {
        return false;
    }
    if req.method == "HEAD" {
        return true;
    }
    let mut chunk = vec![0u8; 256 * 1024];
    loop {
        use std::io::Read;
        match f.read(&mut chunk) {
            Ok(0) => return true,
            Ok(n) => {
                if conn.send(&chunk[..n]).is_err() {
                    return false;
                }
            }
            Err(_) => return false,
        }
    }
}
