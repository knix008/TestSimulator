//! The UI port: a WebSocket for the page (`/ws`), recorded calls (`/rec/<id>.webm`) and, in web mode,
//! the page's files.
//!
//! Only this computer can reach it (the host binds it to a loopback address). A WebSocket is accepted
//! from the UI port's own pages, from the configured origins with the token, or from a client that sends
//! no Origin at all but has the token (tests, tools); other web pages open in a browser are refused.

use crate::Shared;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::io;
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, mpsc};
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::{Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::Message as Ws;
use tokio_tungstenite::WebSocketStream;

const MAX_HEAD: usize = 16 * 1024;

pub async fn start(shared: Arc<Shared>, bind: SocketAddr) -> io::Result<SocketAddr> {
    let listener = TcpListener::bind(bind).await?;
    let addr = listener.local_addr()?;
    tokio::spawn(async move {
        loop {
            let Ok((stream, from)) = listener.accept().await else { continue };
            if !from.ip().is_loopback() {
                continue;
            }
            let shared = shared.clone();
            tokio::spawn(async move {
                let _ = serve(shared, stream, addr).await;
            });
        }
    });
    Ok(addr)
}

struct Head {
    method: String,
    path: String,
    query: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

/// Reads the request head byte by byte, so nothing after it is consumed.
async fn read_head(stream: &mut TcpStream) -> io::Result<Head> {
    let mut buf = Vec::with_capacity(1024);
    let mut byte = [0u8; 1];
    while !buf.ends_with(b"\r\n\r\n") {
        if stream.read(&mut byte).await? == 0 || buf.len() > MAX_HEAD {
            return Err(io::ErrorKind::InvalidData.into());
        }
        buf.push(byte[0]);
    }
    let text = String::from_utf8_lossy(&buf);
    let mut lines = text.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let method = first.next().unwrap_or("").to_string();
    let target = first.next().unwrap_or("/");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let headers = lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_string(), v.trim().to_string())).collect();
    Ok(Head { method, path: path.to_string(), query: query.to_string(), headers })
}

fn query_value<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query.split('&').filter_map(|p| p.split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| v)
}

fn allowed(shared: &Shared, head: &Head, own: SocketAddr) -> bool {
    let token_ok = query_value(&head.query, "t") == Some(shared.token.as_str());
    match head.get("Origin") {
        None => token_ok,
        Some(origin) => {
            let origin = origin.trim_end_matches('/').to_ascii_lowercase();
            let port = own.port();
            let same = [format!("http://127.0.0.1:{port}"), format!("http://localhost:{port}"), format!("http://[::1]:{port}")];
            if shared.static_dir.is_some() && same.contains(&origin) {
                return true;
            }
            // The dev server of the web page has no way to learn the token; the desktop webview does.
            (token_ok || shared.mode == "web") && shared.allowed_origins.iter().any(|o| o.trim_end_matches('/').eq_ignore_ascii_case(&origin))
        }
    }
}

async fn serve(shared: Arc<Shared>, mut stream: TcpStream, own: SocketAddr) -> io::Result<()> {
    let head = read_head(&mut stream).await?;
    let upgrade = head.get("Upgrade").is_some_and(|u| u.eq_ignore_ascii_case("websocket"));
    if head.path == "/ws" && upgrade {
        if !allowed(&shared, &head, own) {
            return respond(&mut stream, 403, "text/plain", b"forbidden").await;
        }
        let Some(key) = head.get("Sec-WebSocket-Key") else { return respond(&mut stream, 400, "text/plain", b"no key").await };
        let accept = derive_accept_key(key.as_bytes());
        let reply = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n");
        stream.write_all(reply.as_bytes()).await?;
        let mut config = WebSocketConfig::default();
        config.max_message_size = Some(8 << 20);
        let ws = WebSocketStream::from_raw_socket(stream, Role::Server, Some(config)).await;
        session(shared, ws).await;
        return Ok(());
    }
    if head.method != "GET" && head.method != "HEAD" {
        return respond(&mut stream, 405, "text/plain", b"method not allowed").await;
    }
    if let Some(name) = head.path.strip_prefix("/rec/") {
        return serve_recording(&shared, &mut stream, &head, own, name).await;
    }
    let Some(root) = shared.static_dir.clone() else { return respond(&mut stream, 404, "text/plain", b"not found").await };
    match static_file(&root, &head.path) {
        Some(path) => match tokio::fs::read(&path).await {
            Ok(bytes) => respond(&mut stream, 200, content_type(&path), &bytes).await,
            Err(_) => respond(&mut stream, 404, "text/plain", b"not found").await,
        },
        None => respond(&mut stream, 404, "text/plain", b"not found").await,
    }
}

/// A recorded call for the player. The desktop page sends the token (its page lives on another origin);
/// the web page is served by this port itself. Ids are random 128-bit values, never guessed.
async fn serve_recording(shared: &Shared, stream: &mut TcpStream, head: &Head, own: SocketAddr, name: &str) -> io::Result<()> {
    let token_ok = query_value(&head.query, "t") == Some(shared.token.as_str());
    let same_origin = head.get("Origin").is_none_or(|o| {
        let port = own.port();
        let o = o.trim_end_matches('/').to_ascii_lowercase();
        [format!("http://127.0.0.1:{port}"), format!("http://localhost:{port}"), format!("http://[::1]:{port}")].contains(&o)
    });
    if !(token_ok || (shared.static_dir.is_some() && same_origin) || (shared.mode == "web" && same_origin)) {
        return respond(stream, 403, "text/plain", b"forbidden").await;
    }
    let id = name.strip_suffix(".webm").unwrap_or("");
    let Some(path) = shared.recording_file(id) else { return respond(stream, 404, "text/plain", b"not found").await };
    let Ok(mut file) = tokio::fs::File::open(&path).await else { return respond(stream, 404, "text/plain", b"not found").await };
    let size = file.metadata().await?.len();
    let (start, end, partial) = match head.get("Range").and_then(|r| byte_range(r, size)) {
        Some((a, b)) => (a, b, true),
        None if head.get("Range").is_some() && size > 0 => {
            let reply = format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            stream.write_all(reply.as_bytes()).await?;
            return stream.shutdown().await;
        }
        None => (0, size.saturating_sub(1), false),
    };
    let length = if size == 0 { 0 } else { end - start + 1 };
    let status = if partial { "206 Partial Content" } else { "200 OK" };
    let range = if partial { format!("Content-Range: bytes {start}-{end}/{size}\r\n") } else { String::new() };
    let reply = format!(
        "HTTP/1.1 {status}\r\nContent-Type: video/webm\r\nContent-Length: {length}\r\nAccept-Ranges: bytes\r\n{range}Cache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(reply.as_bytes()).await?;
    if head.method == "GET" && length > 0 {
        file.seek(io::SeekFrom::Start(start)).await?;
        let mut left = length;
        let mut buf = vec![0u8; 64 * 1024];
        while left > 0 {
            let want = left.min(buf.len() as u64) as usize;
            let n = file.read(&mut buf[..want]).await?;
            if n == 0 {
                break;
            }
            stream.write_all(&buf[..n]).await?;
            left -= n as u64;
        }
    }
    stream.shutdown().await
}

/// One "bytes=a-b" range (also "a-" and "-n") inside a file of `size` bytes: the first and last byte.
fn byte_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if size == 0 {
        return None;
    }
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (size.saturating_sub(n), size - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() { size - 1 } else { b.parse::<u64>().ok()?.min(size - 1) };
        (start, end)
    };
    (start <= end && start < size).then_some((start, end))
}

/// The file for a URL path inside `root`; `..` and absolute parts are refused.
fn static_file(root: &Path, url_path: &str) -> Option<PathBuf> {
    let decoded = percent_decode(url_path)?;
    let relative = decoded.trim_start_matches('/');
    let relative = if relative.is_empty() { "index.html" } else { relative };
    let mut path = root.to_path_buf();
    for part in Path::new(relative).components() {
        match part {
            Component::Normal(p) => path.push(p),
            _ => return None,
        }
    }
    path.is_file().then_some(path)
}

fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

async fn respond(stream: &mut TcpStream, code: u16, kind: &str, body: &[u8]) -> io::Result<()> {
    let reason = match code {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Method Not Allowed",
    };
    let head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nPermissions-Policy: camera=(self), microphone=(self), display-capture=(self)\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.shutdown().await
}

/// Numbers the page connections (a recording belongs to the connection that started it).
static SESSIONS: AtomicU64 = AtomicU64::new(1);

/// One page: requests in, responses and events out; binary messages are pieces of a recording.
async fn session(shared: Arc<Shared>, ws: WebSocketStream<TcpStream>) {
    let me = SESSIONS.fetch_add(1, Ordering::Relaxed);
    let (mut sink, mut source) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        while let Some(text) = rx.recv().await {
            if sink.send(Ws::text(text)).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });
    let mut events = shared.subscribe();
    let event_tx = tx.clone();
    let forwarder = tokio::spawn(async move {
        loop {
            match events.recv().await {
                Ok(text) => {
                    if event_tx.send(text).is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    let _ = event_tx.send(json!({ "ev": "resync" }).to_string());
                }
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });
    while let Some(Ok(frame)) = source.next().await {
        let text = match frame {
            Ws::Text(text) => text.to_string(),
            // Written here, in order, before the next message is read (so rec.stop comes after the last piece).
            Ws::Binary(data) => {
                shared.rec_chunk(&data);
                continue;
            }
            Ws::Close(_) => break,
            _ => continue,
        };
        let Ok(request) = serde_json::from_str::<Value>(&text) else { continue };
        if request["op"] == "rec.start" {
            let reply = match shared.rec_start(&request, me) {
                Ok(data) => json!({ "re": request["rq"], "ok": true, "data": data }),
                Err(error) => json!({ "re": request["rq"], "ok": false, "error": error }),
            };
            let _ = tx.send(reply.to_string());
            continue;
        }
        let shared = shared.clone();
        let tx = tx.clone();
        tokio::spawn(async move {
            let id = request["rq"].clone();
            let op = request["op"].as_str().unwrap_or("").to_string();
            let reply = match shared.op(&op, &request).await {
                Ok(data) => json!({ "re": id, "ok": true, "data": data }),
                Err(error) => json!({ "re": id, "ok": false, "error": error }),
            };
            let _ = tx.send(reply.to_string());
        });
    }
    forwarder.abort();
    drop(tx);
    let _ = writer.await;
    // The page went away while recording (reload, crash): keep what arrived.
    shared.rec_abandon(me);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn byte_ranges_for_the_player() {
        assert_eq!(byte_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(byte_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(byte_range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(byte_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(byte_range("bytes=100-", 100), None);
        assert_eq!(byte_range("bytes=5-2", 100), None);
        assert_eq!(byte_range("items=0-1", 100), None);
    }

    #[test]
    fn static_paths_stay_inside_the_root() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("index.html"), "x").unwrap();
        std::fs::create_dir(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets").join("a b.js"), "x").unwrap();
        assert!(static_file(dir.path(), "/").is_some());
        assert!(static_file(dir.path(), "/assets/a%20b.js").is_some());
        assert!(static_file(dir.path(), "/../secret").is_none());
        assert!(static_file(dir.path(), "/assets/..%2F..%2Fsecret").is_none());
        assert!(static_file(dir.path(), "/%zz").is_none());
        assert!(static_file(dir.path(), "/missing.js").is_none());
    }
}
