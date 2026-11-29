//! WebSocket client (tokio-tungstenite on our own TCP/TLS/proxy connection).

use super::cookies::{self, Cookie};
use super::proxy::{self, ProxyOptions};
use super::tls::TlsOptions;
use super::transport::{self, ConnectParams};
use super::util::{b64, err, io_err, now_ms, unb64, NetError, NetResult, Url};
use super::{lock, NetState, Sink};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, protocol::frame::coding::CloseCode, protocol::CloseFrame, Message};

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WsOptions {
    #[serde(flatten)]
    pub tls: TlsOptions,
    pub proxy: Option<ProxyOptions>,
    pub use_system_proxy: Option<bool>,
    pub timeout_ms: Option<f64>,
    pub max_message_bytes: Option<f64>,
    pub cookie_jar: Option<Vec<Cookie>>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WsHandshake {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub protocol: Option<String>,
    pub extensions: Option<String>,
}

enum WsCmd {
    Send(Message, oneshot::Sender<NetResult<()>>),
    Close(CloseFrame, oneshot::Sender<NetResult<()>>),
}

pub struct WsHandle {
    tx: mpsc::UnboundedSender<WsCmd>,
    generation: u64,
}

pub fn ws_error(e: &tungstenite::Error) -> NetError {
    use tungstenite::Error as E;
    match e {
        E::Io(io) => io_err(io, "WebSocket"),
        E::Capacity(c) => err("ETOOLARGE", format!("WebSocket message too large: {c}")),
        E::Protocol(p) => err("EPROTO", format!("WebSocket protocol error: {p}")),
        E::Http(resp) => {
            let body = resp.body().as_ref().map(|b| String::from_utf8_lossy(&b[..b.len().min(2048)]).into_owned()).unwrap_or_default();
            let reason = resp.status().canonical_reason().unwrap_or("");
            let mut msg = format!("unexpected status {} {reason}", resp.status().as_u16());
            if !body.is_empty() {
                msg.push_str(&format!(" — {body}"));
            }
            err("EPROTO", msg)
        }
        E::HttpFormat(h) => err("EINVAL", format!("invalid handshake request: {h}")),
        E::Url(u) => err("EINVAL", format!("invalid WebSocket URL: {u}")),
        E::ConnectionClosed | E::AlreadyClosed => err("ECONNRESET", "the WebSocket is closed"),
        other => err("EUNKNOWN", other.to_string()),
    }
}

fn emit(sink: &Sink, id: &str, kind: &str, extra: serde_json::Value) {
    let mut v = json!({ "id": id, "type": kind, "at": now_ms() });
    if let (Some(o), serde_json::Value::Object(e)) = (v.as_object_mut(), extra) {
        o.extend(e);
    }
    sink("ws-event", v);
}

/// Opens a WebSocket: resolves with the handshake response; events follow as `ws-event`.
pub async fn connect(state: Arc<NetState>, sink: Sink, id: String, url: String, headers: Vec<(String, String)>, protocols: Vec<String>, opts: WsOptions) -> NetResult<WsHandshake> {
    let mut u = Url::parse(&url)?;
    match u.scheme.as_str() {
        "ws" | "wss" => {}
        "http" => u.scheme = "ws".into(),
        "https" => u.scheme = "wss".into(),
        other => return Err(err("EINVAL", format!("unsupported scheme {other}:// (ws or wss)"))),
    }
    let proxy = proxy::resolve(opts.proxy.as_ref(), opts.use_system_proxy.unwrap_or(false), &u)?;
    let work = async {
        let c = transport::connect(ConnectParams {
            host: &u.host,
            port: u.port,
            tls: if u.is_tls() { Some((&opts.tls, vec!["http/1.1"])) } else { None },
            proxy: proxy.as_ref(),
            forward_http: false,
            local_address: None,
            no_delay: true,
        })
        .await?;
        let uri = format!("{}://{}{}", u.scheme, u.host_header(), u.path_query);
        let mut request = uri.as_str().into_client_request().map_err(|e| ws_error(&e))?;
        {
            let h = request.headers_mut();
            for (k, v) in &headers {
                let name = http::HeaderName::from_bytes(k.as_bytes()).map_err(|_| err("EINVAL", format!("invalid header name {k}")))?;
                let value = http::HeaderValue::from_bytes(v.as_bytes()).map_err(|_| err("EINVAL", format!("invalid value for header {k}")))?;
                if ["host", "sec-websocket-key", "sec-websocket-version", "upgrade", "connection"].contains(&name.as_str()) {
                    h.insert(name, value);
                } else {
                    h.append(name, value);
                }
            }
            let protos: Vec<&str> = protocols.iter().map(|p| p.trim()).filter(|p| !p.is_empty()).collect();
            if !protos.is_empty() {
                h.insert("sec-websocket-protocol", http::HeaderValue::from_str(&protos.join(", ")).map_err(|_| err("EINVAL", "invalid subprotocol"))?);
            }
            if let Some(jar) = &opts.cookie_jar {
                let jc = cookies::header_for(jar, &u, now_ms());
                if !jc.is_empty() {
                    let merged = match h.get("cookie").and_then(|v| v.to_str().ok()) {
                        Some(existing) if !existing.is_empty() => format!("{existing}; {jc}"),
                        _ => jc,
                    };
                    h.insert("cookie", http::HeaderValue::from_str(&merged).map_err(|_| err("EINVAL", "invalid cookie"))?);
                }
            }
        }
        let max = opts.max_message_bytes.filter(|m| *m > 0.0).map(|m| m as usize).unwrap_or(64 << 20);
        let cfg = tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(max)).max_frame_size(Some(max));
        let (stream, resp) = tokio_tungstenite::client_async_with_config(request, c.io, Some(cfg)).await.map_err(|e| ws_error(&e))?;
        Ok::<_, NetError>((stream, resp))
    };
    let (stream, resp) = match opts.timeout_ms.filter(|t| *t > 0.0) {
        Some(ms) => tokio::time::timeout(std::time::Duration::from_secs_f64(ms / 1000.0), work)
            .await
            .map_err(|_| err("ETIMEDOUT", format!("WebSocket handshake took longer than {ms} ms")))??,
        None => work.await?,
    };
    let headers: Vec<(String, String)> = resp.headers().iter().map(|(k, v)| (k.as_str().to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
    let get = |n: &str| resp.headers().get(n).and_then(|v| v.to_str().ok()).map(str::to_string);
    let handshake = WsHandshake { status: resp.status().as_u16(), protocol: get("sec-websocket-protocol"), extensions: get("sec-websocket-extensions"), headers };

    let (tx, mut rx) = mpsc::unbounded_channel::<WsCmd>();
    let generation = state.next_seq();
    if let Some(old) = lock(&state.ws).insert(id.clone(), WsHandle { tx, generation }) {
        let (r, _) = oneshot::channel();
        let _ = old.tx.send(WsCmd::Close(CloseFrame { code: CloseCode::Away, reason: "replaced".into() }, r));
    }
    let st = state.clone();
    tokio::spawn(async move {
        let mut ws = stream;
        let mut close_code: Option<u16> = None;
        let mut close_reason = String::new();
        let mut closing_since: Option<tokio::time::Instant> = None;
        loop {
            let deadline = closing_since.map(|t| t + std::time::Duration::from_secs(5));
            tokio::select! {
                msg = ws.next() => match msg {
                    Some(Ok(Message::Text(t))) => emit(&sink, &id, "text", json!({ "data": t.as_str() })),
                    Some(Ok(Message::Binary(b))) => emit(&sink, &id, "binary", json!({ "data": b64(&b) })),
                    Some(Ok(Message::Ping(p))) => emit(&sink, &id, "ping", json!({ "data": b64(&p) })),
                    Some(Ok(Message::Pong(p))) => emit(&sink, &id, "pong", json!({ "data": b64(&p) })),
                    Some(Ok(Message::Close(frame))) => {
                        match frame {
                            Some(f) => {
                                close_code = Some(u16::from(f.code));
                                close_reason = f.reason.as_str().to_string();
                            }
                            None => close_code = Some(1005),
                        }
                        if closing_since.is_none() {
                            closing_since = Some(tokio::time::Instant::now());
                        }
                    }
                    Some(Ok(Message::Frame(_))) => {}
                    Some(Err(tungstenite::Error::ConnectionClosed)) | Some(Err(tungstenite::Error::AlreadyClosed)) | None => break,
                    Some(Err(e)) => {
                        if close_code.is_none() {
                            emit(&sink, &id, "error", json!({ "error": ws_error(&e).to_string() }));
                        }
                        break;
                    }
                },
                cmd = rx.recv() => match cmd {
                    Some(WsCmd::Send(m, reply)) => {
                        let r = ws.send(m).await.map_err(|e| ws_error(&e));
                        let _ = reply.send(r);
                    }
                    Some(WsCmd::Close(frame, reply)) => {
                        let r = ws.close(Some(frame)).await.map_err(|e| ws_error(&e));
                        let _ = reply.send(r);
                        if closing_since.is_none() {
                            closing_since = Some(tokio::time::Instant::now());
                        }
                    }
                    None => {
                        let _ = ws.close(None).await;
                        if closing_since.is_none() {
                            closing_since = Some(tokio::time::Instant::now());
                        }
                    }
                },
                _ = async { match deadline { Some(d) => tokio::time::sleep_until(d).await, None => std::future::pending().await } } => break,
            }
        }
        {
            let mut map = lock(&st.ws);
            if map.get(&id).map(|h| h.generation == generation).unwrap_or(false) {
                map.remove(&id);
            }
        }
        emit(&sink, &id, "close", json!({ "code": close_code.unwrap_or(1006), "reason": close_reason }));
    });
    Ok(handshake)
}

fn sender(state: &NetState, id: &str) -> NetResult<mpsc::UnboundedSender<WsCmd>> {
    lock(&state.ws).get(id).map(|h| h.tx.clone()).ok_or_else(|| err("EINVAL", format!("WebSocket {id} is not open")))
}

pub async fn send(state: &NetState, id: &str, kind: &str, data: &str) -> NetResult<()> {
    let msg = match kind {
        "text" => Message::text(data.to_string()),
        "binary" => Message::binary(unb64(data)?),
        "ping" => Message::Ping(unb64(data)?.into()),
        "pong" => Message::Pong(unb64(data)?.into()),
        other => return Err(err("EINVAL", format!("unknown WebSocket message kind {other}"))),
    };
    let tx = sender(state, id)?;
    let (r, rx) = oneshot::channel();
    tx.send(WsCmd::Send(msg, r)).map_err(|_| err("ECONNRESET", "the WebSocket is closed"))?;
    rx.await.map_err(|_| err("ECONNRESET", "the WebSocket is closed"))?
}

pub async fn close(state: &NetState, id: &str, code: Option<u16>, reason: Option<String>) -> NetResult<()> {
    let Ok(tx) = sender(state, id) else { return Ok(()) };
    let frame = CloseFrame { code: CloseCode::from(code.unwrap_or(1000)), reason: reason.unwrap_or_default().into() };
    let (r, rx) = oneshot::channel();
    if tx.send(WsCmd::Close(frame, r)).is_err() {
        return Ok(());
    }
    match rx.await {
        Ok(Err(e)) if e.code != "ECONNRESET" => Err(e),
        _ => Ok(()),
    }
}
