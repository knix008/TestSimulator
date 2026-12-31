//! MyLaTeX on the web. One program: it gives out the page, keeps accounts and projects in one folder, typesets,
//! and joins those who write in the same text.
//!
//!   mylatex-server [--port 1580] [--host 127.0.0.1] [--data folder] [--site folder] [--local] [--port-file file]
//!
//! `--local`: for one person on this computer, without accounts (listens on this computer only).
//! Behind a proxy that speaks HTTPS (see doc/ARCHITECTURE.md) it serves the world.
mod api;
mod keep;
mod live;

use api::{App, Cookie};
use axum::body::{Body, Bytes};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::Router;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

struct Shared { app: App, site: PathBuf, next: AtomicU64 }
type S = Arc<Shared>;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help" || a == "-h") { println!("mylatex-server [--port 1580] [--host 127.0.0.1] [--data folder] [--site folder] [--local] [--port-file file]"); return }
    let value = |name: &str, env: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned()).or_else(|| std::env::var(env).ok().filter(|v| !v.is_empty()));
    let here = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)).unwrap_or_default();
    let data = value("--data", "MYLATEX_DATA").map(PathBuf::from).unwrap_or_else(|| here.join("data"));
    let site = value("--site", "MYLATEX_SITE").map(PathBuf::from).unwrap_or_else(|| here.join("site"));
    let local = args.iter().any(|a| a == "--local");
    let host = if local { "127.0.0.1".into() } else { value("--host", "MYLATEX_HOST").unwrap_or_else(|| "127.0.0.1".into()) };
    let port: u16 = value("--port", "MYLATEX_PORT").and_then(|p| p.parse().ok()).unwrap_or(1580);
    let stop = |m: String| -> ! { eprintln!("{m}"); std::process::exit(1) };
    if !site.join("index.html").is_file() { stop(format!("no page in {}", site.display())) }
    let mut app = App::new(&data, local).unwrap_or_else(|e| stop(e));
    app.desk.with.push(site.join("assets/fonts"));
    match app.desk.seed(&here.join("tex-cache.zip")) { Ok(true) => println!("the engine's files are unpacked"), Ok(false) => {} Err(e) => eprintln!("the engine's files could not be unpacked: {e}") }
    if texbuild::engine::builtin().is_none() { eprintln!("the typesetting engine is missing: nothing can be made into a PDF") }
    let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await.unwrap_or_else(|e| stop(format!("{host}:{port}: {e}")));
    let at = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    println!("MyLaTeX on http://{}:{at}/", if host == "0.0.0.0" { "127.0.0.1" } else { &host });
    if let Some(code) = app.first() { println!("Code for the first account (the administrator's): {code}") }
    if let Some(f) = value("--port-file", "MYLATEX_PORT_FILE") { let _ = std::fs::write(f, at.to_string()); }
    let shared: S = Arc::new(Shared { app, site, next: AtomicU64::new(1) });
    let s = shared.clone();
    tokio::spawn(async move { loop { tokio::time::sleep(Duration::from_secs(2)).await; let s = s.clone(); let _ = tokio::task::spawn_blocking(move || s.app.write_down(s.app.live.unwritten(None))).await; } });
    let router = Router::new().route("/api/call", post(call)).route("/api/live", get(live)).fallback(any(page)).layer(DefaultBodyLimit::max(64 << 20)).with_state(shared.clone());
    let end = async { let ctrl = tokio::signal::ctrl_c(); #[cfg(unix)] { let mut t = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signals"); tokio::select! { _ = ctrl => {}, _ = t.recv() => {} } } #[cfg(not(unix))] { let _ = ctrl.await; } };
    // Open connections would keep it waiting: what is not written yet is written, then it ends.
    tokio::select! { r = axum::serve(listener, router) => if let Err(e) = r { eprintln!("{e}") }, _ = end => {} }
    shared.app.write_down(shared.app.live.unwritten(None)); let _ = shared.app.keep().save();
}

fn cookie(h: &HeaderMap) -> Option<String> { h.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|p| p.trim().strip_prefix("mylatex=").map(String::from)) }
fn framed(v: &Value, bytes: &[u8]) -> Vec<u8> { let t = v.to_string().into_bytes(); let mut o = Vec::with_capacity(4 + t.len() + bytes.len()); o.extend((t.len() as u32).to_le_bytes()); o.extend(t); o.extend(bytes); o }

/// `[length: u32][{"m": method, "v": arguments}][bytes]` → `[length: u32][{"ok": …} or {"error": …}][bytes]`
async fn call(State(s): State<S>, headers: HeaderMap, body: Bytes) -> Response {
    // A form of another site cannot send this header.
    if !headers.contains_key("x-mylatex") { return StatusCode::FORBIDDEN.into_response() }
    let secure = headers.get("x-forwarded-proto").is_some_and(|v| v == "https"); let c = cookie(&headers);
    let Some((v, at)) = body.get(..4).and_then(|n| { let n = u32::from_le_bytes([n[0], n[1], n[2], n[3]]) as usize; let j = body.get(4..4usize.checked_add(n)?)?; Some((serde_json::from_slice::<Value>(j).ok()?, 4 + n)) }) else { return StatusCode::BAD_REQUEST.into_response() };
    let method = v["m"].as_str().unwrap_or("").to_string(); let data = body.slice(at..);
    let turn = if matches!(method.as_str(), "build" | "package_install" | "package_again" | "package_try" | "package_add" | "ps_pdf" | "typeset") { s.app.builds.acquire().await.ok() } else { None };
    let t = s.clone();
    let r = tokio::task::spawn_blocking(move || { let u = t.app.who(c.as_deref()); t.app.call(u.as_ref(), c.as_deref(), &method, &v["v"], &data) }).await.unwrap_or_else(|e| Err(e.to_string()));
    drop(turn);
    let mut out = HeaderMap::new(); out.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream")); out.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    let b = match r { Ok((v, b, c)) => {
        let set = |c: &str, age: u64| HeaderValue::from_str(&format!("mylatex={c}; Path=/; HttpOnly; SameSite=Lax; Max-Age={age}{}", if secure { "; Secure" } else { "" })).ok();
        if let Some(h) = match c { Cookie::Keep => None, Cookie::Set(c) => set(&c, keep::MONTH / 1000), Cookie::Clear => set("", 0) } { out.insert(header::SET_COOKIE, h); }
        framed(&json!({ "ok": v }), &b)
    } Err(e) => framed(&json!({ "error": e }), &[]) };
    (out, b).into_response()
}

async fn live(State(s): State<S>, headers: HeaderMap, up: WebSocketUpgrade) -> Response {
    let get = |k: header::HeaderName| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let origin = get(header::ORIGIN); let host = headers.get("x-forwarded-host").and_then(|v| v.to_str().ok()).map(String::from).unwrap_or_else(|| get(header::HOST));
    if !origin.is_empty() && origin.split("//").nth(1) != Some(host.as_str()) { return StatusCode::FORBIDDEN.into_response() }
    let Some(user) = s.app.who(cookie(&headers).as_deref()) else { return StatusCode::UNAUTHORIZED.into_response() };
    up.max_message_size(16 << 20).on_upgrade(move |w| talk(s, user, w))
}
async fn talk(s: S, user: keep::User, mut w: WebSocket) {
    let id = s.next.fetch_add(1, Ordering::Relaxed); let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let _ = tx.send(json!({ "t": "hi", "id": id }).to_string());
    s.app.live.join(id, live::Conn { user: user.id.clone(), name: user.name.clone(), tx: tx.clone(), projects: Default::default() });
    let mut beat = tokio::time::interval(Duration::from_secs(25)); let mut quiet = 0;
    loop {
        tokio::select! {
            m = rx.recv() => { let Some(m) = m else { break }; if w.send(Message::Text(m.into())).await.is_err() { break } }
            _ = beat.tick() => { quiet += 1; if quiet > 3 || w.send(Message::Ping(Bytes::new())).await.is_err() { break } }
            m = w.recv() => match m {
                Some(Ok(Message::Text(t))) => { quiet = 0; if let Ok(v) = serde_json::from_str::<Value>(&t) { if let Some(a) = tokio::task::block_in_place(|| s.app.heard(id, &user, &v)) { let _ = tx.send(a.to_string()); } } }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => quiet = 0,
            },
        }
    }
    let _ = tokio::task::spawn_blocking(move || s.app.write_down(s.app.live.leave(id, None))).await;
}

const TYPES: [(&str, &str); 19] = [("html", "text/html; charset=utf-8"), ("js", "text/javascript; charset=utf-8"), ("css", "text/css; charset=utf-8"), ("json", "application/json; charset=utf-8"), ("md", "text/markdown; charset=utf-8"), ("svg", "image/svg+xml"), ("png", "image/png"), ("jpg", "image/jpeg"), ("webp", "image/webp"), ("ico", "image/x-icon"), ("wasm", "application/wasm"), ("ttf", "font/ttf"), ("otf", "font/otf"), ("woff2", "font/woff2"), ("txt", "text/plain; charset=utf-8"), ("tex", "text/plain; charset=utf-8"), ("bib", "text/plain; charset=utf-8"), ("pdf", "application/pdf"), ("csv", "text/plain; charset=utf-8")];
const TOPS: [&str; 7] = ["index.html", "src", "vendor", "doc", "assets", "samples", "test"];
/// The files of the page. From the sources (they have a folder `public`) nothing is remembered by the browser.
async fn page(State(s): State<S>, method: Method, uri: Uri) -> Response {
    if method != Method::GET && method != Method::HEAD { return StatusCode::METHOD_NOT_ALLOWED.into_response() }
    let path = percent(uri.path()); let rel = path.trim_start_matches('/'); let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel.split(['/', '\\']).any(|p| p == ".." || p.contains(':') || p.starts_with('.')) { return StatusCode::NOT_FOUND.into_response() }
    let sources = s.site.join("public").is_dir(); let top = rel.split('/').next().unwrap_or("");
    let file = if sources && !TOPS.contains(&top) { s.site.join("public").join(rel) } else if sources || top != "test" { s.site.join(rel) } else { return StatusCode::NOT_FOUND.into_response() };
    let body = match tokio::fs::read(&file).await {
        Ok(b) => b,
        Err(_) if rel == "buildinfo.js" => format!("window.__MYLATEX_BUILD__ = {{ version: '{}' }};\n", env!("CARGO_PKG_VERSION")).into_bytes(),
        Err(_) => return StatusCode::NOT_FOUND.into_response(),
    };
    let ext = rel.rsplit('.').next().unwrap_or("").to_lowercase(); let kind = TYPES.iter().find(|t| t.0 == ext).map_or("application/octet-stream", |t| t.1);
    let r = Response::builder().header(header::CONTENT_TYPE, kind).header(header::CACHE_CONTROL, if sources { "no-store" } else { "no-cache" }).header(header::X_CONTENT_TYPE_OPTIONS, "nosniff").header(header::REFERRER_POLICY, "same-origin")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https: http://localhost:* http://127.0.0.1:*; worker-src 'self' blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    r.body(Body::from(if method == Method::HEAD { vec![] } else { body })).unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
fn percent(s: &str) -> String {
    let b = s.as_bytes(); let (mut o, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() { if b[i] == b'%' { if let Some(n) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) { o.push(n); i += 3; continue } } o.push(b[i]); i += 1 }
    String::from_utf8_lossy(&o).into_owned()
}
