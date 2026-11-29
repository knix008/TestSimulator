//! gRPC transport: one HTTP/2 stream per call, length-prefixed messages (optionally gzip), trailers → status.
//! The page encodes and decodes the protobuf messages.

use super::proxy::{self, ProxyOptions};
use super::tls::TlsOptions;
use super::transport::{self, ConnGuard, ConnectParams};
use super::util::{b64, err, now_ms, percent_decode, unb64, NetError, NetResult, Url};
use super::{lock, NetState, Sink};
use bytes::{Buf, Bytes, BytesMut};
use serde::Deserialize;
use serde_json::json;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GrpcOptions {
    #[serde(flatten)]
    pub tls: TlsOptions,
    pub timeout_ms: Option<f64>,
    pub max_message_bytes: Option<f64>,
    pub compression: Option<String>,
    pub proxy: Option<ProxyOptions>,
}

pub struct GrpcHandle {
    stream: Arc<tokio::sync::Mutex<Option<h2::SendStream<Bytes>>>>,
    gzip: bool,
    reader: tokio::task::AbortHandle,
    done: Arc<AtomicBool>,
    sink: Sink,
    generation: u64,
}

fn emit(sink: &Sink, id: &str, kind: &str, extra: serde_json::Value) {
    let mut v = json!({ "id": id, "type": kind, "at": now_ms() });
    if let (Some(o), serde_json::Value::Object(e)) = (v.as_object_mut(), extra) {
        o.extend(e);
    }
    sink("grpc-event", v);
}

fn h2_err(e: &h2::Error, what: &str) -> NetError {
    if let Some(io) = e.get_io() {
        return super::util::io_err(io, what);
    }
    err("EPROTO", format!("{what}: {e}"))
}

fn headers_list(map: &http::HeaderMap) -> Vec<(String, String)> {
    map.iter().map(|(k, v)| (k.as_str().to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect()
}

/// HTTP status → gRPC status (the gRPC HTTP/2 protocol document).
pub fn http_to_grpc(status: u16) -> u32 {
    match status {
        400 => 13,
        401 => 16,
        403 => 7,
        404 => 12,
        429 | 502 | 503 | 504 => 14,
        _ => 2,
    }
}

/// One length-prefixed message.
pub fn frame(data: &[u8], gzip: bool) -> NetResult<Bytes> {
    let (flag, payload) = if gzip {
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(data).map_err(|e| err("EUNKNOWN", e.to_string()))?;
        (1u8, enc.finish().map_err(|e| err("EUNKNOWN", e.to_string()))?)
    } else {
        (0u8, data.to_vec())
    };
    let mut out = BytesMut::with_capacity(5 + payload.len());
    out.extend_from_slice(&[flag]);
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(&payload);
    Ok(out.freeze())
}

/// Takes one complete message off the front of `buf` (decompressed), if there is one.
pub fn deframe(buf: &mut BytesMut, max: usize, encoding: Option<&str>) -> Result<Option<Vec<u8>>, (u32, String)> {
    if buf.len() < 5 {
        return Ok(None);
    }
    let flag = buf[0];
    let len = u32::from_be_bytes([buf[1], buf[2], buf[3], buf[4]]) as usize;
    if len > max {
        return Err((8, format!("message of {len} bytes is larger than the limit of {max}")));
    }
    if buf.len() < 5 + len {
        return Ok(None);
    }
    buf.advance(5);
    let payload = buf.split_to(len).to_vec();
    if flag & 1 == 0 {
        return Ok(Some(payload));
    }
    match encoding.map(|e| e.trim().to_ascii_lowercase()).as_deref() {
        Some("gzip") => {
            let mut out = Vec::new();
            flate2::read::GzDecoder::new(&payload[..]).take(max as u64 + 1).read_to_end(&mut out).map_err(|e| (13, format!("invalid gzip message: {e}")))?;
            Ok(Some(out))
        }
        Some("deflate") => {
            let mut out = Vec::new();
            flate2::read::ZlibDecoder::new(&payload[..]).take(max as u64 + 1).read_to_end(&mut out).map_err(|e| (13, format!("invalid deflate message: {e}")))?;
            Ok(Some(out))
        }
        other => Err((12, format!("compressed message with unsupported encoding {other:?}"))),
    }
}

async fn send_bytes(stream: &mut h2::SendStream<Bytes>, mut data: Bytes, end: bool) -> NetResult<()> {
    while !data.is_empty() {
        stream.reserve_capacity(data.len());
        let n = match std::future::poll_fn(|cx| stream.poll_capacity(cx)).await {
            Some(Ok(n)) if n > 0 => n.min(data.len()),
            Some(Ok(_)) => continue,
            Some(Err(e)) => return Err(h2_err(&e, "sending")),
            None => return Err(err("ECONNRESET", "the call is closed")),
        };
        let part = data.split_to(n);
        stream.send_data(part, false).map_err(|e| h2_err(&e, "sending"))?;
    }
    if end {
        stream.send_data(Bytes::new(), true).map_err(|e| h2_err(&e, "sending"))?;
    }
    Ok(())
}

fn finish_once(done: &AtomicBool) -> bool {
    !done.swap(true, Ordering::SeqCst)
}

pub async fn open(state: Arc<NetState>, sink: Sink, id: String, url: String, path: String, metadata: Vec<(String, String)>, opts: GrpcOptions) -> NetResult<()> {
    let u = Url::parse(&url)?;
    if u.scheme != "http" && u.scheme != "https" && u.scheme != "grpc" && u.scheme != "grpcs" {
        return Err(err("EINVAL", format!("unsupported scheme {}:// (http or https)", u.scheme)));
    }
    let tls = u.scheme == "https" || u.scheme == "grpcs";
    cancel(&state, &id).await;
    let proxy = proxy::resolve(opts.proxy.as_ref(), false, &u)?;
    let gzip = opts.compression.as_deref().map(|c| c.eq_ignore_ascii_case("gzip")).unwrap_or(false);
    let max = opts.max_message_bytes.filter(|m| *m > 0.0).map(|m| m as usize).unwrap_or(64 << 20);
    let timeout = opts.timeout_ms.filter(|t| *t > 0.0);
    let guard = ConnGuard::new(&state.live_conns);
    let connect = async {
        let c = transport::connect(ConnectParams {
            host: &u.host,
            port: u.port,
            tls: if tls { Some((&opts.tls, vec!["h2"])) } else { None },
            proxy: proxy.as_ref(),
            forward_http: false,
            local_address: None,
            no_delay: true,
        })
        .await?;
        if tls && c.alpn.as_deref() != Some("h2") {
            return Err(err("EPROTO", "the server did not agree to HTTP/2 (ALPN h2)"));
        }
        let (send, conn) = h2::client::Builder::new().handshake::<_, Bytes>(c.io).await.map_err(|e| h2_err(&e, "HTTP/2 handshake"))?;
        tokio::spawn(async move {
            let _guard = guard;
            let _ = conn.await;
        });
        let mut send = send.ready().await.map_err(|e| h2_err(&e, "HTTP/2 connection"))?;
        let scheme = if tls { "https" } else { "http" };
        let path = if path.starts_with('/') { path.clone() } else { format!("/{path}") };
        let mut b = http::Request::builder().method("POST").uri(format!("{scheme}://{}{path}", u.host_header())).version(http::Version::HTTP_2);
        let mut has_ua = false;
        for (k, v) in &metadata {
            let name = http::HeaderName::from_bytes(k.trim().as_bytes()).map_err(|_| err("EINVAL", format!("invalid metadata key {k}")))?;
            if name.as_str().starts_with(':') || ["content-type", "te", "connection", "host"].contains(&name.as_str()) {
                continue;
            }
            has_ua |= name == http::header::USER_AGENT;
            let value = http::HeaderValue::from_bytes(v.as_bytes()).map_err(|_| err("EINVAL", format!("invalid value for metadata {k}")))?;
            b = b.header(name, value);
        }
        b = b.header("content-type", "application/grpc").header("te", "trailers");
        if !has_ua {
            b = b.header("user-agent", "MyPostMaster-grpc/1.0");
        }
        if let Some(ms) = timeout {
            b = b.header("grpc-timeout", format!("{}m", ms.ceil() as u64));
        }
        if gzip {
            b = b.header("grpc-encoding", "gzip");
        }
        b = b.header("grpc-accept-encoding", "gzip, identity");
        let req = b.body(()).map_err(|e| err("EINVAL", format!("invalid gRPC request: {e}")))?;
        let (resp, stream) = send.send_request(req, false).map_err(|e| h2_err(&e, "opening the call"))?;
        Ok::<_, NetError>((resp, stream))
    };
    let (resp_fut, stream) = match timeout {
        Some(ms) => tokio::time::timeout(std::time::Duration::from_secs_f64(ms / 1000.0), connect).await.map_err(|_| err("ETIMEDOUT", format!("could not connect within {ms} ms")))??,
        None => connect.await?,
    };
    let stream = Arc::new(tokio::sync::Mutex::new(Some(stream)));
    let done = Arc::new(AtomicBool::new(false));
    let generation = state.next_seq();
    let (st, sk, dn, rid, strm) = (state.clone(), sink.clone(), done.clone(), id.clone(), stream.clone());
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<()>();
    let reader = tokio::spawn(async move {
        let _ = ready_rx.await;
        let work = async {
            let resp = resp_fut.await.map_err(|e| h2_err(&e, "waiting for the response"))?;
            let status = resp.status().as_u16();
            let headers = headers_list(resp.headers());
            sk("grpc-event", json!({ "id": rid, "type": "headers", "at": now_ms(), "headers": headers }));
            let encoding = resp.headers().get("grpc-encoding").and_then(|v| v.to_str().ok()).map(str::to_string);
            let is_grpc = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).map(|c| c.starts_with("application/grpc")).unwrap_or(false);
            let head_status = resp.headers().get("grpc-status").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u32>().ok());
            let head_message = resp.headers().get("grpc-message").and_then(|v| v.to_str().ok()).map(percent_decode);
            let mut body = resp.into_body();
            let mut buf = BytesMut::new();
            let mut failure: Option<(u32, String)> = None;
            if status == 200 && is_grpc {
                while let Some(chunk) = body.data().await {
                    let chunk = chunk.map_err(|e| h2_err(&e, "reading the response"))?;
                    let _ = body.flow_control().release_capacity(chunk.len());
                    buf.extend_from_slice(&chunk);
                    loop {
                        match deframe(&mut buf, max, encoding.as_deref()) {
                            Ok(Some(m)) => sk("grpc-event", json!({ "id": rid, "type": "message", "at": now_ms(), "data": b64(&m) })),
                            Ok(None) => break,
                            Err(f) => {
                                failure = Some(f);
                                break;
                            }
                        }
                    }
                    if failure.is_some() {
                        break;
                    }
                }
            } else {
                while let Some(chunk) = body.data().await {
                    let Ok(chunk) = chunk else { break };
                    let _ = body.flow_control().release_capacity(chunk.len());
                }
            }
            if let Some((code, message)) = failure {
                if let Some(mut s) = strm.lock().await.take() {
                    s.send_reset(h2::Reason::CANCEL);
                }
                return Ok((code, message, Vec::new()));
            }
            let trailers = if body.is_end_stream() && head_status.is_some() { None } else { body.trailers().await.map_err(|e| h2_err(&e, "reading the trailers"))? };
            let trailer_list = trailers.as_ref().map(headers_list).unwrap_or_default();
            let t_status = trailers.as_ref().and_then(|t| t.get("grpc-status")).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u32>().ok());
            let t_message = trailers.as_ref().and_then(|t| t.get("grpc-message")).and_then(|v| v.to_str().ok()).map(percent_decode);
            if status != 200 {
                let code = t_status.or(head_status).unwrap_or_else(|| http_to_grpc(status));
                let reason = super::util::reason_phrase(status);
                let detail = t_message.or(head_message).filter(|m| !m.is_empty());
                let message = match detail {
                    Some(d) => format!("HTTP {status} {reason}: {d}"),
                    None => format!("HTTP {status} {reason}"),
                };
                return Ok((code, message, trailer_list));
            }
            if !is_grpc && t_status.is_none() && head_status.is_none() {
                return Ok((2, "the response is not gRPC (content-type is not application/grpc)".to_string(), trailer_list));
            }
            match t_status.or(head_status) {
                Some(code) => {
                    let list = if trailers.is_some() { trailer_list } else { headers };
                    Ok((code, t_message.or(head_message).unwrap_or_default(), list))
                }
                None => Ok((2, "the server sent no grpc-status".to_string(), trailer_list)),
            }
        };
        let result: NetResult<(u32, String, Vec<(String, String)>)> = match timeout {
            Some(ms) => match tokio::time::timeout(std::time::Duration::from_secs_f64(ms / 1000.0), work).await {
                Ok(r) => r,
                Err(_) => {
                    if let Some(mut s) = strm.lock().await.take() {
                        s.send_reset(h2::Reason::CANCEL);
                    }
                    Ok((4, "Deadline exceeded".to_string(), Vec::new()))
                }
            },
            None => work.await,
        };
        {
            let mut map = lock(&st.grpc);
            if map.get(&rid).map(|h| h.generation == generation).unwrap_or(false) {
                map.remove(&rid);
            }
        }
        if finish_once(&dn) {
            match result {
                Ok((status, message, trailers)) => sk("grpc-event", json!({ "id": rid, "type": "end", "at": now_ms(), "status": status, "message": message, "trailers": trailers })),
                Err(e) => sk("grpc-event", json!({ "id": rid, "type": "error", "at": now_ms(), "error": e.to_string() })),
            }
        }
    });
    lock(&state.grpc).insert(id, GrpcHandle { stream, gzip, reader: reader.abort_handle(), done, sink, generation });
    let _ = ready_tx.send(());
    Ok(())
}

pub async fn send(state: &NetState, id: &str, data: &str) -> NetResult<()> {
    let bytes = unb64(data)?;
    let (stream, gzip) = lock(&state.grpc).get(id).map(|h| (h.stream.clone(), h.gzip)).ok_or_else(|| err("EINVAL", format!("gRPC call {id} is not open")))?;
    let framed = frame(&bytes, gzip)?;
    let mut s = stream.lock().await;
    let st = s.as_mut().ok_or_else(|| err("EINVAL", "the request stream is already ended"))?;
    send_bytes(st, framed, false).await
}

pub async fn end(state: &NetState, id: &str) -> NetResult<()> {
    let stream = lock(&state.grpc).get(id).map(|h| h.stream.clone()).ok_or_else(|| err("EINVAL", format!("gRPC call {id} is not open")))?;
    let mut s = stream.lock().await;
    if let Some(mut st) = s.take() {
        send_bytes(&mut st, Bytes::new(), true).await?;
    }
    Ok(())
}

pub async fn cancel(state: &NetState, id: &str) {
    let Some(h) = lock(&state.grpc).remove(id) else { return };
    h.reader.abort();
    if let Some(mut st) = h.stream.lock().await.take() {
        st.send_reset(h2::Reason::CANCEL);
    }
    if finish_once(&h.done) {
        emit(&h.sink, id, "end", json!({ "status": 1, "message": "Cancelled", "trailers": [] }));
    }
}
