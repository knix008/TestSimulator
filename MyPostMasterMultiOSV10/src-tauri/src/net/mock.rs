//! Mock servers: the engine accepts HTTP/1.1 requests, hands each to the page (`mock-request`) and writes the answer
//! the page gives with `mock_respond` (504 after 30 s without one).

use super::h1::{self, Conn, ConnInfo, Framing};
use super::util::{b64, err, has_header, now_ms, reason_phrase, unb64, NetResult};
use super::{lock, NetState, Sink};
use serde::Serialize;
use serde_json::json;
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpListener;
use tokio::sync::{oneshot, watch};

pub const MAX_BODY: u64 = 50 * 1024 * 1024;
const ANSWER_TIMEOUT_SECS: u64 = 30;

pub struct MockHandle {
    stop: watch::Sender<bool>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MockStarted {
    pub port: u16,
    pub url: String,
}

#[derive(Debug, Clone)]
pub struct MockAnswer {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub delay_ms: f64,
}

fn pending_key(server: &str, req: &str) -> String {
    format!("{server}\u{1}{req}")
}

/// Binds the listener (host default 127.0.0.1, port 0 = any free one).
pub async fn bind(host: Option<String>, port: u16) -> NetResult<TcpListener> {
    let host = host.filter(|h| !h.trim().is_empty()).unwrap_or_else(|| "127.0.0.1".into());
    TcpListener::bind((host.trim().trim_start_matches('[').trim_end_matches(']'), port))
        .await
        .map_err(|e| if e.kind() == std::io::ErrorKind::AddrInUse { err("EINVAL", format!("port {port} is already in use")) } else { err("EINVAL", format!("cannot listen on {host}:{port}: {e}")) })
}

pub async fn start(state: Arc<NetState>, sink: Sink, id: String, host: Option<String>, port: u16) -> NetResult<MockStarted> {
    stop(&state, &id);
    let listener = bind(host, port).await?;
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    let (tx, rx) = watch::channel(false);
    lock(&state.mocks).insert(id.clone(), MockHandle { stop: tx });
    let st = state.clone();
    let server = id.clone();
    tokio::spawn(async move {
        let mut stop_rx = rx.clone();
        loop {
            tokio::select! {
                _ = stop_rx.changed() => break,
                accepted = listener.accept() => {
                    let Ok((stream, addr)) = accepted else { continue };
                    let _ = stream.set_nodelay(true);
                    let (st, sink, server, stop) = (st.clone(), sink.clone(), server.clone(), rx.clone());
                    tokio::spawn(async move {
                        let mut stop2 = stop.clone();
                        tokio::select! {
                            _ = stop2.changed() => {}
                            _ = serve_connection(st, sink, server, Box::new(stream), addr.to_string()) => {}
                        }
                    });
                }
            }
        }
    });
    Ok(MockStarted { port, url: format!("http://127.0.0.1:{port}") })
}

pub fn stop(state: &NetState, id: &str) {
    if let Some(h) = lock(&state.mocks).remove(id) {
        let _ = h.stop.send(true);
    }
    let prefix = pending_key(id, "");
    lock(&state.mock_pending).retain(|k, _| !k.starts_with(&prefix));
}

pub fn respond(state: &NetState, server: &str, req: &str, status: u16, headers: Vec<(String, String)>, body: &str, delay_ms: Option<f64>) -> NetResult<()> {
    let body = unb64(body)?;
    let tx = lock(&state.mock_pending).remove(&pending_key(server, req)).ok_or_else(|| err("EINVAL", format!("no request {req} is waiting on mock {server} (answered, timed out or stopped)")))?;
    let _ = tx.send(MockAnswer { status, headers, body, delay_ms: delay_ms.unwrap_or(0.0) });
    Ok(())
}

/// Writes a response. `chunk` = the headers ask for chunked transfer encoding.
pub async fn write_response(conn: &mut Conn, status: u16, headers: &[(String, String)], body: &[u8], head_only: bool, close: bool) -> NetResult<()> {
    let mut hs: Vec<(String, String)> = headers.to_vec();
    let chunked = h1::request_framing(headers) == Framing::Chunked;
    let bodyless = (100..200).contains(&status) || status == 204 || status == 304;
    if !bodyless && !chunked && !has_header(headers, "content-length") {
        hs.push(("Content-Length".into(), body.len().to_string()));
    }
    if close && !has_header(headers, "connection") {
        hs.push(("Connection".into(), "close".into()));
    }
    hs.retain(|(k, v)| !(k.contains(['\r', '\n']) || v.contains(['\r', '\n'])));
    let reason = reason_phrase(status);
    let mut out = h1::head_bytes(&format!("HTTP/1.1 {status} {}", if reason.is_empty() { "Unknown" } else { reason }), &hs);
    if !head_only && !bodyless {
        if chunked {
            if !body.is_empty() {
                out.extend_from_slice(format!("{:x}\r\n", body.len()).as_bytes());
                out.extend_from_slice(body);
                out.extend_from_slice(b"\r\n");
            }
            out.extend_from_slice(b"0\r\n\r\n");
        } else {
            out.extend_from_slice(body);
        }
    }
    conn.write_all(&out).await?;
    conn.flush().await
}

/// Reads a request body (Content-Length or chunked) up to `limit`. Err(ETOOLARGE) beyond it.
pub async fn read_request_body(conn: &mut Conn, framing: Framing, limit: u64) -> NetResult<Vec<u8>> {
    if let Framing::Length(n) = framing {
        if n > limit {
            return Err(err("ETOOLARGE", format!("request body of {n} bytes is over the limit")));
        }
    }
    let mut body = Vec::new();
    let mut over = false;
    conn.read_body(framing, |d| {
        if body.len() as u64 + d.len() as u64 > limit {
            over = true;
            return false;
        }
        body.extend_from_slice(d);
        true
    })
    .await?;
    if over {
        return Err(err("ETOOLARGE", "request body is over the limit"));
    }
    Ok(body)
}

async fn serve_connection(state: Arc<NetState>, sink: Sink, server: String, io: super::transport::BoxIo, remote: String) {
    let mut conn = Conn::new(io, ConnInfo::default(), None);
    loop {
        let Ok(Some((raw, _))) = conn.read_head().await else { return };
        let head = match h1::parse_request_head(&raw) {
            Ok(h) => h,
            Err(e) => {
                let _ = write_response(&mut conn, 400, &[("Content-Type".into(), "text/plain".into())], e.to_string().as_bytes(), false, true).await;
                return;
            }
        };
        let keep = h1::keep_alive(head.version, &head.headers);
        if super::util::header(&head.headers, "expect").map(|v| v.eq_ignore_ascii_case("100-continue")).unwrap_or(false) {
            let _ = conn.io.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await;
        }
        let body = match read_request_body(&mut conn, h1::request_framing(&head.headers), MAX_BODY).await {
            Ok(b) => b,
            Err(e) => {
                let status = if e.code == "ETOOLARGE" { 413 } else { 400 };
                let _ = write_response(&mut conn, status, &[("Content-Type".into(), "text/plain".into())], e.msg.as_bytes(), false, true).await;
                return;
            }
        };
        let req_id = format!("r{}", state.next_seq());
        let (tx, rx) = oneshot::channel();
        lock(&state.mock_pending).insert(pending_key(&server, &req_id), tx);
        sink(
            "mock-request",
            json!({
                "server": server, "req": req_id, "method": head.method, "url": head.target, "httpVersion": head.version,
                "headers": head.headers, "body": b64(&body), "remoteAddress": remote, "at": now_ms(),
            }),
        );
        let answer = match tokio::time::timeout(std::time::Duration::from_secs(ANSWER_TIMEOUT_SECS), rx).await {
            Ok(Ok(a)) => a,
            _ => {
                lock(&state.mock_pending).remove(&pending_key(&server, &req_id));
                MockAnswer {
                    status: 504,
                    headers: vec![("Content-Type".into(), "text/plain; charset=utf-8".into())],
                    body: b"The mock server got no answer for this request within 30 seconds.".to_vec(),
                    delay_ms: 0.0,
                }
            }
        };
        if answer.delay_ms > 0.0 {
            tokio::time::sleep(std::time::Duration::from_secs_f64(answer.delay_ms.min(600_000.0) / 1000.0)).await;
        }
        // The page may close the connection with its own Connection: close.
        let keep = keep && h1::keep_alive("HTTP/1.1", &answer.headers);
        let head_only = head.method.eq_ignore_ascii_case("HEAD");
        if write_response(&mut conn, answer.status, &answer.headers, &answer.body, head_only, !keep).await.is_err() || !keep {
            let _ = conn.io.shutdown().await;
            return;
        }
    }
}
