//! The capture proxy: plain HTTP requests are forwarded and recorded whole; HTTPS (CONNECT) is tunnelled without
//! decryption and recorded as a tunnel entry when it closes.

use super::decode::Collector;
use super::h1::{self, Conn, ConnInfo, Framing};
use super::mock::{bind, read_request_body, write_response, MAX_BODY};
use super::tls::TlsOptions;
use super::transport::{self, BoxIo, ConnectParams};
use super::util::{b64, err, header, ms_since, now_ms, NetError, NetResult, Url};
use super::{lock, NetState, Sink};
use serde_json::json;
use std::sync::Arc;
use std::time::Instant;
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;

pub struct ProxyHandle {
    stop: watch::Sender<bool>,
}

pub async fn start(state: Arc<NetState>, sink: Sink, id: String, host: Option<String>, port: u16) -> NetResult<u16> {
    stop(&state, &id);
    let listener = bind(host, port).await?;
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    let (tx, rx) = watch::channel(false);
    lock(&state.proxies).insert(id.clone(), ProxyHandle { stop: tx });
    tokio::spawn(async move {
        let mut stop_rx = rx.clone();
        loop {
            tokio::select! {
                _ = stop_rx.changed() => break,
                accepted = listener.accept() => {
                    let Ok((stream, _)) = accepted else { continue };
                    let _ = stream.set_nodelay(true);
                    let (sink, id, stop) = (sink.clone(), id.clone(), rx.clone());
                    tokio::spawn(async move {
                        let mut stop2 = stop.clone();
                        tokio::select! {
                            _ = stop2.changed() => {}
                            _ = serve(sink, id, Box::new(stream)) => {}
                        }
                    });
                }
            }
        }
    });
    Ok(port)
}

pub fn stop(state: &NetState, id: &str) {
    if let Some(h) = lock(&state.proxies).remove(id) {
        let _ = h.stop.send(true);
    }
}

fn emit(sink: &Sink, id: &str, entry: serde_json::Value) {
    sink("proxy-capture", json!({ "id": id, "entry": entry }));
}

const DROP_FORWARD: &[&str] = &["proxy-connection", "proxy-authorization", "connection", "keep-alive", "transfer-encoding", "content-length", "te", "upgrade"];

struct Forwarded {
    head: h1::RespHead,
    raw_body: Vec<u8>,
}

async fn forward(url: &Url, method: &str, headers: &[(String, String)], body: &[u8]) -> NetResult<Forwarded> {
    let tls_opts = TlsOptions::default();
    let c = transport::connect(ConnectParams {
        host: &url.host,
        port: url.port,
        tls: if url.is_tls() { Some((&tls_opts, vec!["http/1.1"])) } else { None },
        proxy: None,
        forward_http: false,
        local_address: None,
        no_delay: true,
    })
    .await?;
    let mut out: Vec<(String, String)> = headers.iter().filter(|(k, _)| !DROP_FORWARD.contains(&k.to_ascii_lowercase().as_str())).cloned().collect();
    if !super::util::has_header(&out, "host") {
        out.insert(0, ("Host".into(), url.host_header()));
    }
    if !body.is_empty() || ["POST", "PUT", "PATCH"].contains(&method.to_ascii_uppercase().as_str()) {
        out.push(("Content-Length".into(), body.len().to_string()));
    }
    out.push(("Connection".into(), "close".into()));
    let mut conn = Conn::new(c.io, ConnInfo::default(), None);
    let mut msg = h1::head_bytes(&format!("{method} {} HTTP/1.1", url.path_query), &out);
    msg.extend_from_slice(body);
    conn.write_all(&msg).await?;
    conn.flush().await?;
    let head = loop {
        let (raw, _) = conn.read_head().await?.ok_or_else(|| err("ECONNRESET", "the server closed the connection without answering"))?;
        let head = h1::parse_response_head(&raw)?;
        if (100..200).contains(&head.status) && head.status != 101 {
            continue;
        }
        break head;
    };
    let framing = h1::response_framing(method, head.status, &head.headers);
    let mut raw_body = Vec::new();
    let mut over = false;
    conn.read_body(framing, |d| {
        if raw_body.len() as u64 + d.len() as u64 > MAX_BODY {
            over = true;
            return false;
        }
        raw_body.extend_from_slice(d);
        true
    })
    .await?;
    if over {
        return Err(err("ETOOLARGE", "response body over 50 MB"));
    }
    Ok(Forwarded { head, raw_body })
}

async fn tunnel(sink: &Sink, id: &str, mut client: Conn, target: &str, version: &str, request_headers: &[(String, String)]) {
    let t0 = Instant::now();
    let at = now_ms();
    let entry = |bytes_up: u64, bytes_down: u64, status: u16, error: Option<String>| {
        json!({
            "at": at, "method": "CONNECT", "url": target, "httpVersion": version, "requestHeaders": request_headers, "requestBody": "",
            "status": status, "statusText": super::util::reason_phrase(status), "responseHeaders": [], "responseBody": "",
            "timeMs": ms_since(t0), "tunnel": true, "bytesUp": bytes_up, "bytesDown": bytes_down, "error": error,
        })
    };
    let (host, port) = match target.rsplit_once(':') {
        Some((h, p)) => (h.trim_start_matches('[').trim_end_matches(']').to_string(), p.parse::<u16>().unwrap_or(443)),
        None => (target.to_string(), 443),
    };
    let upstream = match tokio::net::TcpStream::connect((host.as_str(), port)).await {
        Ok(s) => s,
        Err(e) => {
            let _ = write_response(&mut client, 502, &[("Content-Type".into(), "text/plain".into())], format!("cannot reach {target}: {e}").as_bytes(), false, true).await;
            emit(sink, id, entry(0, 0, 502, Some(super::util::io_err(&e, &format!("connecting to {target}")).to_string())));
            return;
        }
    };
    if client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n").await.is_err() {
        return;
    }
    let _ = client.flush().await;
    let mut upstream: BoxIo = Box::new(upstream);
    let early = std::mem::take(&mut client.buf);
    let mut up = early.len() as u64;
    if !early.is_empty() && upstream.write_all(&early).await.is_err() {
        emit(sink, id, entry(up, 0, 200, Some("the server closed the tunnel".into())));
        return;
    }
    let result = tokio::io::copy_bidirectional(&mut client.io, &mut upstream).await;
    let (a, b, error) = match result {
        Ok((a, b)) => (a, b, None),
        Err(e) => (0, 0, Some(e.to_string())),
    };
    up += a;
    emit(sink, id, entry(up, b, 200, error));
}

async fn serve(sink: Sink, id: String, io: BoxIo) {
    let mut client = Conn::new(io, ConnInfo::default(), None);
    loop {
        let Ok(Some((raw, _))) = client.read_head().await else { return };
        let Ok(head) = h1::parse_request_head(&raw) else {
            let _ = write_response(&mut client, 400, &[], b"bad request", false, true).await;
            return;
        };
        if head.method.eq_ignore_ascii_case("CONNECT") {
            tunnel(&sink, &id, client, &head.target, head.version, &head.headers).await;
            return;
        }
        let t0 = Instant::now();
        let at = now_ms();
        let keep = h1::keep_alive(head.version, &head.headers);
        let url = if head.target.contains("://") {
            Url::parse(&head.target)
        } else {
            let host = header(&head.headers, "host").unwrap_or("").to_string();
            if host.is_empty() {
                Err(err("EINVAL", "request has no absolute URL and no Host header"))
            } else {
                Url::parse(&format!("http://{host}{}", head.target))
            }
        };
        let body = match read_request_body(&mut client, h1::request_framing(&head.headers), MAX_BODY).await {
            Ok(b) => b,
            Err(_) => {
                let _ = write_response(&mut client, 413, &[], b"request body too large", false, true).await;
                return;
            }
        };
        let result: Result<Forwarded, NetError> = match &url {
            Ok(u) => forward(u, &head.method, &head.headers, &body).await,
            Err(e) => Err(e.clone()),
        };
        let url_text = url.as_ref().map(|u| u.full()).unwrap_or_else(|_| head.target.clone());
        match result {
            Ok(f) => {
                let mut col = Collector::new("", None, false, true, header(&f.head.headers, "content-encoding"), MAX_BODY, None);
                col.push(&f.raw_body);
                col.finish();
                let head_only = h1::response_framing(&head.method, f.head.status, &f.head.headers) == Framing::None;
                let mut out: Vec<(String, String)> = f.head.headers.iter().filter(|(k, _)| !["transfer-encoding", "connection", "keep-alive", "content-length", "proxy-connection"].contains(&k.to_ascii_lowercase().as_str())).cloned().collect();
                if head_only {
                    if let Some(cl) = header(&f.head.headers, "content-length") {
                        out.push(("Content-Length".into(), cl.to_string()));
                    }
                }
                let written = write_response(&mut client, f.head.status, &out, &f.raw_body, head_only, !keep).await;
                emit(
                    &sink,
                    &id,
                    json!({
                        "at": at, "method": head.method, "url": url_text, "httpVersion": head.version, "requestHeaders": head.headers,
                        "requestBody": b64(&body), "status": f.head.status, "statusText": f.head.reason, "responseHeaders": f.head.headers,
                        "responseBody": b64(&col.body), "timeMs": ms_since(t0), "tunnel": false, "error": null,
                    }),
                );
                if written.is_err() || !keep {
                    let _ = client.io.shutdown().await;
                    return;
                }
            }
            Err(e) => {
                let _ = write_response(&mut client, 502, &[("Content-Type".into(), "text/plain".into())], e.to_string().as_bytes(), false, !keep).await;
                emit(
                    &sink,
                    &id,
                    json!({
                        "at": at, "method": head.method, "url": url_text, "httpVersion": head.version, "requestHeaders": head.headers,
                        "requestBody": b64(&body), "status": 502, "statusText": "Bad Gateway", "responseHeaders": [], "responseBody": "",
                        "timeMs": ms_since(t0), "tunnel": false, "error": e.to_string(),
                    }),
                );
                if !keep {
                    return;
                }
            }
        }
    }
}
