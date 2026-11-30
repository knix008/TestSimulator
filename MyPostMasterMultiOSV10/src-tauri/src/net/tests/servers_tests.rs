//! Proxies (HTTP forward / CONNECT, SOCKS5), the capture proxy, mock servers, raw sockets, OAuth loopback.

use super::support::*;
use crate::net::proxy::ProxyOptions;
use crate::net::{capture, http, mock, oauth, sock};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[tokio::test]
async fn capture_proxy_forwards_and_tunnels() {
    let origin = http_server(|g| {
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        std::io::Write::write_all(&mut gz, format!("origin saw {} {}", g.head.target, String::from_utf8_lossy(&g.body)).as_bytes()).unwrap();
        ans(201, &[("Content-Encoding", "gzip"), ("X-Origin", "yes")], &gz.finish().unwrap())
    })
    .await;
    let st = state();
    let rec = Recorder::default();
    let port = capture::start(st.clone(), rec.sink(), "cap".into(), None, 0).await.unwrap();
    assert_eq!(st.stats().proxies, 1);

    // Plain HTTP through the capture proxy as a forwarding proxy (absolute-form).
    let mut r = req(&format!("http://127.0.0.1:{}/item?x=1", origin.port()));
    r.method = "POST".into();
    r.body = Some(crate::net::body::ReqBody::Text { text: "hi".into() });
    r.options.proxy = Some(ProxyOptions { url: format!("http://127.0.0.1:{port}"), ..Default::default() });
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.status, 201);
    assert_eq!(resp.body_bytes(), b"origin saw /item?x=1 hi");
    assert_eq!(resp.remote_address, format!("127.0.0.1:{port}"));
    let entries = rec.wait("proxy-capture", |l| !l.is_empty()).await;
    let e = &entries[0]["entry"];
    assert_eq!(e["method"], "POST");
    assert_eq!(e["status"], 201);
    assert_eq!(e["tunnel"], false);
    assert_eq!(e["url"], format!("http://127.0.0.1:{}/item?x=1", origin.port()));
    assert_eq!(crate::net::util::unb64(e["responseBody"].as_str().unwrap()).unwrap(), b"origin saw /item?x=1 hi");
    assert_eq!(crate::net::util::unb64(e["requestBody"].as_str().unwrap()).unwrap(), b"hi");

    // HTTPS through CONNECT: tunnelled, recorded when the tunnel closes.
    let pki = pki();
    let cfg = server_config(vec![pki.self_signed_der.clone()], pki.self_signed_key.clone(), &["http/1.1"], None);
    let tls_origin = https_server(cfg, |_| ans(200, &[], b"through the tunnel")).await;
    let mut r = req(&format!("https://localhost:{}/", tls_origin.port()));
    r.options.tls.verify_tls = Some(false);
    r.options.keep_alive = Some(false);
    r.options.proxy = Some(ProxyOptions { url: format!("127.0.0.1:{port}"), ..Default::default() });
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.body_bytes(), b"through the tunnel");
    let entries = rec.wait("proxy-capture", |l| l.len() >= 2).await;
    let t = &entries[1]["entry"];
    assert_eq!(t["tunnel"], true);
    assert_eq!(t["method"], "CONNECT");
    assert_eq!(t["url"], format!("localhost:{}", tls_origin.port()));
    assert!(t["bytesUp"].as_u64().unwrap() > 100 && t["bytesDown"].as_u64().unwrap() > 100);

    // Bypass list: direct connection.
    let mut r = req(&format!("http://127.0.0.1:{}/b", origin.port()));
    r.options.proxy = Some(ProxyOptions { url: format!("http://127.0.0.1:{port}"), bypass: Some(vec!["127.0.0.1".into()]), ..Default::default() });
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.remote_address, format!("127.0.0.1:{}", origin.port()));

    capture::stop(&st, "cap");
    assert_eq!(st.stats().proxies, 0);
}

#[tokio::test]
async fn proxy_authentication_and_refusal() {
    // A proxy that wants credentials.
    let proxy = listen(|s| async move {
        let mut conn = crate::net::h1::Conn::new(Box::new(s), Default::default(), None);
        let Ok(Some((raw, _))) = conn.read_head().await else { return };
        let head = crate::net::h1::parse_request_head(&raw).unwrap();
        let auth = crate::net::util::header(&head.headers, "proxy-authorization").unwrap_or("").to_string();
        let ok = auth == format!("Basic {}", crate::net::util::b64(b"user:pass"));
        let status = if ok { "200 OK" } else { "407 Proxy Authentication Required" };
        let body = format!("{} {}", head.method, head.target);
        let _ = conn.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
    })
    .await;
    let st = state();
    let mut r = req("http://example.test/x");
    r.options.proxy = Some(ProxyOptions { url: format!("http://user:pass@127.0.0.1:{}", proxy.port()), ..Default::default() });
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.status, 200);
    assert_eq!(resp.body_bytes(), b"GET http://example.test/x");
    let mut r = req("https://example.test/x");
    r.options.proxy = Some(ProxyOptions { url: format!("http://127.0.0.1:{}", proxy.port()), username: Some("bad".into()), password: Some("x".into()), ..Default::default() });
    let e = http::send(st.clone(), None, r).await.unwrap_err();
    assert_eq!(e.code, "EPROXY");
    assert!(e.msg.contains("407"), "{e}");
}

#[tokio::test]
async fn socks5_proxy() {
    let origin = http_server(|g| ans(200, &[], format!("via socks {}", g.head.target).as_bytes())).await;
    let count = Arc::new(AtomicUsize::new(0));
    let socks = socks5_server(false, count.clone()).await;
    let st = state();
    for scheme in ["socks5", "socks5h"] {
        let mut r = req(&format!("http://localhost:{}/s", origin.port()));
        r.options.proxy = Some(ProxyOptions { url: format!("{scheme}://127.0.0.1:{}", socks.port()), ..Default::default() });
        r.options.keep_alive = Some(false);
        let resp = http::send(st.clone(), None, r).await.unwrap();
        assert_eq!(resp.body_bytes(), b"via socks /s");
    }
    assert_eq!(count.load(Ordering::SeqCst), 2);
    let authed = socks5_server(true, count.clone()).await;
    let mut r = req(&format!("http://127.0.0.1:{}/a", origin.port()));
    r.options.proxy = Some(ProxyOptions { url: format!("socks5://u:p@127.0.0.1:{}", authed.port()), ..Default::default() });
    assert_eq!(http::send(st.clone(), None, r).await.unwrap().body_bytes(), b"via socks /a");
    let mut r = req(&format!("http://127.0.0.1:{}/a", origin.port()));
    r.options.proxy = Some(ProxyOptions { url: format!("socks5://u:wrong@127.0.0.1:{}", authed.port()), ..Default::default() });
    assert_eq!(http::send(st.clone(), None, r).await.unwrap_err().code, "EPROXY");
}

#[tokio::test]
async fn mock_server_round_trip() {
    let st = state();
    let rec = Recorder::default();
    let inner = rec.sink();
    let st2 = st.clone();
    // The "page": answers every request.
    let sink: crate::net::Sink = Arc::new(move |name: &str, v: serde_json::Value| {
        inner(name, v.clone());
        if name == "mock-request" {
            let st = st2.clone();
            tokio::spawn(async move {
                let path = v["url"].as_str().unwrap().to_string();
                if path == "/silent" {
                    return;
                }
                let body = format!("{} {} {}", v["method"].as_str().unwrap(), path, String::from_utf8_lossy(&crate::net::util::unb64(v["body"].as_str().unwrap()).unwrap()));
                mock::respond(&st, v["server"].as_str().unwrap(), v["req"].as_str().unwrap(), 202, vec![("X-Mock".into(), "1".into())], &crate::net::util::b64(body.as_bytes()), Some(50.0)).unwrap();
            });
        }
    });
    let started = mock::start(st.clone(), sink, "m1".into(), None, 0).await.unwrap();
    assert!(started.url.ends_with(&started.port.to_string()));
    let mut r = req(&format!("{}/api/items?id=3", started.url));
    r.method = "PATCH".into();
    r.body = Some(crate::net::body::ReqBody::Text { text: "{\"x\":1}".into() });
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.status, 202);
    assert_eq!(resp.header("x-mock"), Some("1"));
    assert_eq!(resp.body_bytes(), b"PATCH /api/items?id=3 {\"x\":1}");
    assert!(resp.timings.first_byte >= 40.0, "delay {}", resp.timings.first_byte);
    // Keep-alive: the second request reuses the connection.
    let resp = http::send(st.clone(), None, req(&format!("{}/again", started.url))).await.unwrap();
    assert_eq!(resp.timings.tcp, 0.0);
    let reqs = rec.of("mock-request");
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[0]["httpVersion"], "HTTP/1.1");
    assert!(reqs[0]["remoteAddress"].as_str().unwrap().starts_with("127.0.0.1:"));
    assert!(mock::respond(&st, "m1", "nope", 200, vec![], "", None).is_err());
    assert_eq!(st.stats().mocks, 1);
    mock::stop(&st, "m1");
    assert_eq!(st.stats().mocks, 0);
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    let mut r = req(&format!("{}/after-stop", started.url));
    r.options.keep_alive = Some(false);
    assert!(http::send(st.clone(), None, r).await.is_err());
}

#[tokio::test]
async fn raw_socket_echo_and_tls() {
    let echo = listen(|mut s| async move {
        let mut buf = vec![0u8; 1024];
        loop {
            match s.read(&mut buf).await {
                Ok(0) | Err(_) => return,
                Ok(n) => {
                    if &buf[..n] == b"bye" {
                        return;
                    }
                    s.write_all(&buf[..n]).await.unwrap();
                }
            }
        }
    })
    .await;
    let st = state();
    let rec = Recorder::default();
    let opened = sock::open(st.clone(), rec.sink(), "s1".into(), "127.0.0.1".into(), echo.port(), false, Default::default()).await.unwrap();
    assert_eq!(opened.remote_address, format!("127.0.0.1:{}", echo.port()));
    assert!(opened.tls.is_none());
    sock::write(&st, "s1", &crate::net::util::b64(b"\x10\x00ping")).await.unwrap();
    let ev = rec.wait("sock-event", |l| l.iter().any(|e| e["type"] == "data")).await;
    assert_eq!(crate::net::util::unb64(ev[0]["data"].as_str().unwrap()).unwrap(), b"\x10\x00ping");
    assert_eq!(st.stats().sockets, 1);
    // The peer closes → close event, last.
    sock::write(&st, "s1", &crate::net::util::b64(b"bye")).await.unwrap();
    let ev = rec.wait("sock-event", |l| l.iter().any(|e| e["type"] == "close")).await;
    assert_eq!(ev.last().unwrap()["type"], "close");
    assert_eq!(ev.iter().filter(|e| e["type"] == "close").count(), 1);
    assert!(sock::write(&st, "s1", "AA==").await.is_err());

    // TLS with ALPN.
    let pki = pki();
    let cfg = server_config(vec![pki.self_signed_der.clone()], pki.self_signed_key.clone(), &["mqtt"], None);
    let acceptor = tokio_rustls::TlsAcceptor::from(cfg);
    let tls_echo = listen(move |s| {
        let acceptor = acceptor.clone();
        async move {
            let Ok(mut t) = acceptor.accept(s).await else { return };
            let mut buf = vec![0u8; 100];
            let n = t.read(&mut buf).await.unwrap_or(0);
            let _ = t.write_all(&buf[..n]).await;
            let _ = t.flush().await;
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
    })
    .await;
    let rec = Recorder::default();
    let mut opts = sock::SockOptions::default();
    opts.tls.verify_tls = Some(false);
    opts.tls.alpn = Some(vec!["mqtt".into()]);
    let opened = sock::open(st.clone(), rec.sink(), "s2".into(), "localhost".into(), tls_echo.port(), true, opts).await.unwrap();
    assert_eq!(opened.tls.unwrap().alpn.as_deref(), Some("mqtt"));
    sock::write(&st, "s2", &crate::net::util::b64(b"tls!")).await.unwrap();
    rec.wait("sock-event", |l| l.iter().any(|e| e["type"] == "data")).await;
    sock::close(&st, "s2").await;
    let ev = rec.wait("sock-event", |l| l.iter().any(|e| e["type"] == "close")).await;
    assert_eq!(ev.iter().filter(|e| e["type"] == "close").count(), 1);
    assert_eq!(st.stats().sockets, 0);
}

#[tokio::test]
async fn oauth_loopback_callback() {
    let rec = Recorder::default();
    let started = oauth::loopback(rec.sink(), String::new(), 0, "/callback".into(), false).await.unwrap();
    assert!(started.redirect_uri.starts_with("http://127.0.0.1:") && started.redirect_uri.ends_with("/callback"));
    let st = state();
    let base = started.redirect_uri.trim_end_matches("/callback").to_string();
    let resp = http::send(st.clone(), None, req(&format!("{base}/favicon.ico"))).await.unwrap();
    assert_eq!(resp.status, 404);
    let resp = http::send(st.clone(), None, req(&format!("{}?code=abc&state=xyz", started.redirect_uri))).await.unwrap();
    assert_eq!(resp.status, 200);
    assert!(String::from_utf8_lossy(&resp.body_bytes()).contains("close this window"));
    let ev = rec.wait("oauth-callback", |l| !l.is_empty()).await;
    assert_eq!(ev[0]["url"], format!("{}?code=abc&state=xyz", started.redirect_uri));
    assert_eq!(ev[0]["redirectUri"], started.redirect_uri);
    assert!(oauth::is_callback("https://oauth.pstmn.io/v1/callback?code=1", "https://oauth.pstmn.io/v1/callback"));
    assert!(oauth::is_callback("http://localhost/#access_token=t", "http://localhost"));
    assert!(!oauth::is_callback("https://login.example.com/authorize", "https://oauth.pstmn.io/v1/callback"));
}
