//! WebSocket and gRPC against local servers.

use super::support::*;
use crate::net::util::{b64, unb64};
use crate::net::{grpc, ws};
use futures_util::{SinkExt, StreamExt};
use std::sync::Arc;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;

async fn ws_echo() -> std::net::SocketAddr {
    listen(|s| async move {
        let cb = |req: &tokio_tungstenite::tungstenite::handshake::server::Request, mut resp: tokio_tungstenite::tungstenite::handshake::server::Response| {
            if req.uri().path() == "/deny" {
                let mut r = tokio_tungstenite::tungstenite::handshake::server::ErrorResponse::new(Some("go away".into()));
                *r.status_mut() = http::StatusCode::FORBIDDEN;
                return Err(r);
            }
            if let Some(p) = req.headers().get("sec-websocket-protocol") {
                let first = p.to_str().unwrap().split(',').next().unwrap().trim().to_string();
                resp.headers_mut().insert("sec-websocket-protocol", first.parse().unwrap());
            }
            if let Some(c) = req.headers().get("x-token") {
                resp.headers_mut().insert("x-token-echo", c.clone());
            }
            Ok(resp)
        };
        let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(s, cb).await else { return };
        while let Some(Ok(m)) = ws.next().await {
            match m {
                Message::Text(t) if t.as_str() == "close-me" => {
                    let _ = ws.close(Some(CloseFrame { code: CloseCode::from(4001), reason: "bye".into() })).await;
                }
                Message::Text(_) | Message::Binary(_) => {
                    let _ = ws.send(m).await;
                }
                Message::Close(_) => {}
                _ => {}
            }
        }
    })
    .await
}

#[tokio::test]
async fn websocket_echo_text_binary_ping_close() {
    let addr = ws_echo().await;
    let st = state();
    let rec = Recorder::default();
    let hs = ws::connect(
        st.clone(),
        rec.sink(),
        "w1".into(),
        format!("ws://127.0.0.1:{}/chat", addr.port()),
        vec![("X-Token".into(), "t1".into())],
        vec!["graphql-ws".into(), "other".into()],
        Default::default(),
    )
    .await
    .unwrap();
    assert_eq!(hs.status, 101);
    assert_eq!(hs.protocol.as_deref(), Some("graphql-ws"));
    assert!(hs.headers.iter().any(|(k, v)| k == "x-token-echo" && v == "t1"));
    assert_eq!(st.stats().websockets, 1);
    ws::send(&st, "w1", "text", "hello").await.unwrap();
    ws::send(&st, "w1", "binary", &b64(&[1, 2, 3])).await.unwrap();
    ws::send(&st, "w1", "ping", &b64(b"p")).await.unwrap();
    let ev = rec.wait("ws-event", |l| l.len() >= 3).await;
    assert!(ev.iter().any(|e| e["type"] == "text" && e["data"] == "hello"));
    assert!(ev.iter().any(|e| e["type"] == "binary" && unb64(e["data"].as_str().unwrap()).unwrap() == [1, 2, 3]));
    assert!(ev.iter().any(|e| e["type"] == "pong" && unb64(e["data"].as_str().unwrap()).unwrap() == b"p"));
    assert!(ev[0]["at"].as_f64().unwrap() > 1.6e12);
    assert_eq!(ws::send(&st, "w1", "nonsense", "").await.unwrap_err().code, "EINVAL");
    // Our close: the server echoes the code.
    ws::close(&st, "w1", Some(4321), Some("done".into())).await.unwrap();
    let ev = rec.wait("ws-event", |l| l.iter().any(|e| e["type"] == "close")).await;
    let close = ev.last().unwrap();
    assert_eq!(close["type"], "close");
    assert_eq!(close["code"], 4321);
    assert_eq!(close["reason"], "done");
    assert_eq!(st.stats().websockets, 0);
    assert!(ws::send(&st, "w1", "text", "x").await.is_err());

    // The server closes with its own code.
    let rec = Recorder::default();
    ws::connect(st.clone(), rec.sink(), "w2".into(), format!("ws://127.0.0.1:{}/", addr.port()), vec![], vec![], Default::default()).await.unwrap();
    ws::send(&st, "w2", "text", "close-me").await.unwrap();
    let ev = rec.wait("ws-event", |l| l.iter().any(|e| e["type"] == "close")).await;
    assert_eq!(ev.last().unwrap()["code"], 4001);
    assert_eq!(ev.last().unwrap()["reason"], "bye");
}

#[tokio::test]
async fn websocket_rejected_handshake_and_wss() {
    let addr = ws_echo().await;
    let st = state();
    let e = ws::connect(st.clone(), Recorder::default().sink(), "w3".into(), format!("ws://127.0.0.1:{}/deny", addr.port()), vec![], vec![], Default::default()).await.unwrap_err();
    assert_eq!(e.code, "EPROTO");
    assert!(e.msg.contains("unexpected status 403"), "{e}");
    assert!(e.msg.contains("go away"), "{e}");

    let pki = pki();
    let cfg = server_config(vec![pki.self_signed_der.clone()], pki.self_signed_key.clone(), &["http/1.1"], None);
    let acceptor = tokio_rustls::TlsAcceptor::from(cfg);
    let wss = listen(move |s| {
        let acceptor = acceptor.clone();
        async move {
            let Ok(t) = acceptor.accept(s).await else { return };
            let Ok(mut ws) = tokio_tungstenite::accept_async(t).await else { return };
            while let Some(Ok(m)) = ws.next().await {
                if m.is_text() {
                    let _ = ws.send(m).await;
                }
            }
        }
    })
    .await;
    let rec = Recorder::default();
    let url = format!("wss://localhost:{}/", wss.port());
    assert_eq!(ws::connect(st.clone(), rec.sink(), "w4".into(), url.clone(), vec![], vec![], Default::default()).await.unwrap_err().code, "ECERT");
    let mut o = ws::WsOptions::default();
    o.tls.verify_tls = Some(false);
    ws::connect(st.clone(), rec.sink(), "w4".into(), url, vec![], vec![], o).await.unwrap();
    ws::send(&st, "w4", "text", "secure").await.unwrap();
    rec.wait("ws-event", |l| l.iter().any(|e| e["data"] == "secure")).await;
    ws::close(&st, "w4", None, None).await.unwrap();
    let ev = rec.wait("ws-event", |l| l.iter().any(|e| e["type"] == "close")).await;
    assert_eq!(ev.last().unwrap()["code"], 1000);
}

/// gRPC echo service over h2c: /echo.Echo/Unary, /ServerStream (3 replies), /Bidi (each message back),
/// /Fail (trailers-only error), /Gzip (compressed replies).
fn grpc_service() -> H2Handler {
    Arc::new(|req, body| {
        let mut buf = bytes::BytesMut::from(&body[..]);
        let enc = req.headers().get("grpc-encoding").and_then(|v| v.to_str().ok()).map(str::to_string);
        let mut msgs = Vec::new();
        while let Ok(Some(m)) = grpc::deframe(&mut buf, 1 << 20, enc.as_deref()) {
            msgs.push(m);
        }
        let ok_headers = vec![("content-type".to_string(), "application/grpc".to_string())];
        let ok_trailers = Some(vec![("grpc-status".to_string(), "0".to_string()), ("x-trailer".to_string(), "t".to_string())]);
        let ua = req.headers().get("user-agent").map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();
        assert_eq!(req.headers().get("te").unwrap(), "trailers");
        match req.uri().path() {
            "/echo.Echo/Unary" => {
                let mut reply = msgs.first().cloned().unwrap_or_default();
                reply.extend_from_slice(format!(" [{ua}]").as_bytes());
                (200, ok_headers, vec![grpc::frame(&reply, false).unwrap().to_vec()], ok_trailers)
            }
            "/echo.Echo/ServerStream" => {
                let chunks = (1..=3).map(|i| grpc::frame(format!("part {i}").as_bytes(), false).unwrap().to_vec()).collect();
                (200, ok_headers, chunks, ok_trailers)
            }
            "/echo.Echo/Bidi" | "/echo.Echo/Gzip" => {
                let gz = req.uri().path().ends_with("Gzip");
                let mut h = ok_headers.clone();
                if gz {
                    h.push(("grpc-encoding".into(), "gzip".into()));
                }
                // All replies in one DATA frame: tests deframing several messages at once.
                let joined: Vec<u8> = msgs.iter().flat_map(|m| grpc::frame(m, gz).unwrap().to_vec()).collect();
                (200, h, vec![joined], ok_trailers)
            }
            "/echo.Echo/Fail" => (
                200,
                vec![("content-type".into(), "application/grpc".into()), ("grpc-status".into(), "5".into()), ("grpc-message".into(), "item%20not%20found".into())],
                vec![],
                None,
            ),
            _ => (404, vec![], vec![], None),
        }
    })
}

async fn grpc_call(st: &Arc<crate::net::NetState>, addr: std::net::SocketAddr, path: &str, msgs: &[&[u8]], opts: grpc::GrpcOptions) -> Vec<serde_json::Value> {
    let rec = Recorder::default();
    let id = format!("g{}", rand_id());
    grpc::open(st.clone(), rec.sink(), id.clone(), format!("http://127.0.0.1:{}", addr.port()), path.into(), vec![("x-meta".into(), "m".into()), ("trace-bin".into(), b64(b"\x01\x02"))], opts).await.unwrap();
    for m in msgs {
        grpc::send(st, &id, &b64(m)).await.unwrap();
    }
    grpc::end(st, &id).await.unwrap();
    rec.wait("grpc-event", |l| l.iter().any(|e| e["type"] == "end" || e["type"] == "error")).await
}

fn messages(ev: &[serde_json::Value]) -> Vec<String> {
    ev.iter().filter(|e| e["type"] == "message").map(|e| String::from_utf8(unb64(e["data"].as_str().unwrap()).unwrap()).unwrap()).collect()
}

#[tokio::test]
async fn grpc_unary_stream_bidi_and_errors() {
    let addr = h2c_server(grpc_service()).await;
    let st = state();
    let ev = grpc_call(&st, addr, "/echo.Echo/Unary", &[b"hi"], Default::default()).await;
    assert_eq!(ev[0]["type"], "headers");
    assert_eq!(messages(&ev), vec!["hi [MyPostMaster-grpc/1.0]"]);
    let end = ev.last().unwrap();
    assert_eq!(end["type"], "end");
    assert_eq!(end["status"], 0);
    assert!(end["trailers"].as_array().unwrap().iter().any(|t| t[0] == "x-trailer"));

    let ev = grpc_call(&st, addr, "/echo.Echo/ServerStream", &[b"go"], Default::default()).await;
    assert_eq!(messages(&ev), vec!["part 1", "part 2", "part 3"]);

    let ev = grpc_call(&st, addr, "/echo.Echo/Bidi", &[b"a", b"bb", b""], Default::default()).await;
    assert_eq!(messages(&ev), vec!["a", "bb", ""]);

    let opts = grpc::GrpcOptions { compression: Some("gzip".into()), ..Default::default() };
    let ev = grpc_call(&st, addr, "/echo.Echo/Gzip", &[b"zipped one", b"zipped two"], opts).await;
    assert_eq!(messages(&ev), vec!["zipped one", "zipped two"]);

    let ev = grpc_call(&st, addr, "/echo.Echo/Fail", &[b"x"], Default::default()).await;
    let end = ev.last().unwrap();
    assert_eq!(end["type"], "end");
    assert_eq!(end["status"], 5);
    assert_eq!(end["message"], "item not found");

    let ev = grpc_call(&st, addr, "/nope", &[b"x"], Default::default()).await;
    let end = ev.last().unwrap();
    assert_eq!(end["status"], 12);
    assert!(end["message"].as_str().unwrap().contains("404"));
    assert_eq!(ev.iter().filter(|e| e["type"] == "end" || e["type"] == "error").count(), 1);
    assert_eq!(st.stats().grpc_calls, 0);
}

#[tokio::test]
async fn grpc_cancel_and_connection_error() {
    // A server that never answers.
    let addr = listen(|s| async move {
        let Ok(mut conn) = h2::server::handshake(s).await else { return };
        let mut held = Vec::new();
        while let Some(Ok(pair)) = conn.accept().await {
            held.push(pair);
        }
    })
    .await;
    let st = state();
    let rec = Recorder::default();
    grpc::open(st.clone(), rec.sink(), "c1".into(), format!("http://127.0.0.1:{}", addr.port()), "/svc/M".into(), vec![], Default::default()).await.unwrap();
    assert_eq!(st.stats().grpc_calls, 1);
    grpc::cancel(&st, "c1").await;
    let ev = rec.wait("grpc-event", |l| l.iter().any(|e| e["type"] == "end")).await;
    assert_eq!(ev.last().unwrap()["status"], 1);
    assert_eq!(st.stats().grpc_calls, 0);

    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    drop(l);
    let e = grpc::open(st.clone(), rec.sink(), "c2".into(), format!("http://127.0.0.1:{port}"), "/svc/M".into(), vec![], Default::default()).await.unwrap_err();
    assert_eq!(e.code, "ECONNREFUSED");
}
