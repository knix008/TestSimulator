use super::support::*;
use crate::net::body::{Part, ReqBody};
use crate::net::cookies::Cookie;
use crate::net::http::{self, NtlmOptions};
use crate::net::util::header;
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn h(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

#[tokio::test]
async fn content_length_and_header_order_case() {
    let seen = Arc::new(std::sync::Mutex::new(None));
    let s2 = seen.clone();
    let addr = http_server(move |g| {
        *s2.lock().unwrap() = Some(g.head.headers.clone());
        ans(200, &[("X-Custom-Header", "One"), ("x-dup", "a"), ("x-dup", "b")], b"hello world")
    })
    .await;
    let st = state();
    let mut r = req(&format!("http://127.0.0.1:{}/path?q=%20x&b=1", addr.port()));
    r.headers = h(&[("x-LOWER-upper", "1"), ("X-Twice", "a"), ("X-Twice", "b"), ("User-Agent", "MyPostMaster")]);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.status, 200);
    assert_eq!(resp.status_text, "OK");
    assert_eq!(resp.http_version, "HTTP/1.1");
    assert_eq!(resp.body_bytes(), b"hello world");
    assert_eq!(resp.body_size, 11);
    assert_eq!(resp.encoded_size, 11);
    assert!(resp.headers_size > 20);
    assert_eq!(resp.headers.iter().filter(|(k, _)| k == "x-dup").count(), 2);
    assert!(resp.headers.iter().any(|(k, _)| k == "X-Custom-Header"));
    let sent = seen.lock().unwrap().clone().unwrap();
    let names: Vec<&str> = sent.iter().map(|(k, _)| k.as_str()).collect();
    assert_eq!(&names[..5], &["Host", "x-LOWER-upper", "X-Twice", "X-Twice", "User-Agent"]);
    assert!(names.contains(&"Accept-Encoding") && names.contains(&"Connection"));
    assert_eq!(resp.request.headers, sent);
    assert!(resp.remote_address.starts_with("127.0.0.1:"));
    assert!(resp.timings.total > 0.0 && resp.timings.start > 1.6e12);
    assert!(resp.tls.is_none());
}

#[tokio::test]
async fn path_is_sent_byte_exact() {
    let seen = Arc::new(std::sync::Mutex::new(String::new()));
    let s2 = seen.clone();
    let addr = http_server(move |g| {
        *s2.lock().unwrap() = g.head.target.clone();
        ans(200, &[], b"")
    })
    .await;
    http::send(state(), None, req(&format!("http://127.0.0.1:{}/a%2Fb/../c?x=%7B%7D&y=[1]#frag", addr.port()))).await.unwrap();
    assert_eq!(*seen.lock().unwrap(), "/a%2Fb/../c?x=%7B%7D&y=[1]");
}

#[tokio::test]
async fn chunked_gzip_brotli_deflate() {
    let text = b"The quick brown fox jumps over the lazy dog. ".repeat(200);
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    gz.write_all(&text).unwrap();
    let gz = gz.finish().unwrap();
    let mut br = Vec::new();
    {
        let mut w = brotli::CompressorWriter::new(&mut br, 4096, 5, 22);
        w.write_all(&text).unwrap();
    }
    let mut zl = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    zl.write_all(&text).unwrap();
    let zl = zl.finish().unwrap();
    let (gz2, br2, zl2) = (gz.clone(), br.clone(), zl.clone());
    let addr = listen(move |s| {
        let (gz, br, zl) = (gz2.clone(), br2.clone(), zl2.clone());
        async move {
            let handler: Arc<dyn Fn(&Got) -> Answer + Send + Sync> = Arc::new(move |g: &Got| match g.head.target.as_str() {
                "/gzip" => ans(200, &[("Content-Encoding", "gzip")], &gz),
                "/br" => ans(200, &[("Content-Encoding", "br")], &br),
                "/deflate" => ans(200, &[("Content-Encoding", "deflate")], &zl),
                "/chunked" => ans(200, &[("Transfer-Encoding", "chunked"), ("Content-Encoding", "gzip")], &gz),
                _ => ans(404, &[], b""),
            });
            serve_h1(Box::new(s), 1, 0, handler).await;
        }
    })
    .await;
    let st = state();
    for path in ["/gzip", "/br", "/deflate", "/chunked"] {
        let resp = http::send(st.clone(), None, req(&format!("http://127.0.0.1:{}{path}", addr.port()))).await.unwrap();
        assert_eq!(resp.body_bytes(), text, "{path}");
        assert_eq!(resp.body_size, text.len() as u64);
        assert!(resp.encoded_size < text.len() as u64, "{path} encoded {}", resp.encoded_size);
    }
    // decompress off: the raw bytes.
    let mut r = req(&format!("http://127.0.0.1:{}/gzip", addr.port()));
    r.options.decompress = Some(false);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.body_bytes(), gz);
    assert!(header(&resp.request.headers, "accept-encoding").is_none());
}

#[tokio::test]
async fn real_chunked_framing_and_close_delimited() {
    let addr = listen(|mut s| async move {
        let mut buf = vec![0u8; 4096];
        let n = s.read(&mut buf).await.unwrap();
        let req = String::from_utf8_lossy(&buf[..n]).to_string();
        if req.starts_with("GET /chunks") {
            s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5;ext=1\r\nhello\r\n6\r\n world\r\n0\r\nX-Trailer: t\r\n\r\n").await.unwrap();
        } else {
            s.write_all(b"HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\nuntil close").await.unwrap();
            s.shutdown().await.unwrap();
        }
    })
    .await;
    let st = state();
    let resp = http::send(st.clone(), None, req(&format!("http://127.0.0.1:{}/chunks", addr.port()))).await.unwrap();
    assert_eq!(resp.body_bytes(), b"hello world");
    let resp = http::send(st.clone(), None, req(&format!("http://127.0.0.1:{}/close", addr.port()))).await.unwrap();
    assert_eq!(resp.body_bytes(), b"until close");
    assert_eq!(resp.http_version, "HTTP/1.0");
}

#[tokio::test]
async fn keep_alive_reuses_the_connection() {
    let addr = http_server(|g| ans(200, &[], format!("conn {}", g.conn_no).as_bytes())).await;
    let st = state();
    let url = format!("http://127.0.0.1:{}/", addr.port());
    let a = http::send(st.clone(), None, req(&url)).await.unwrap();
    let b = http::send(st.clone(), None, req(&url)).await.unwrap();
    assert_eq!(a.body_bytes(), b.body_bytes());
    assert_eq!(b.timings.tcp, 0.0);
    assert_eq!(b.timings.dns, 0.0);
    assert!(a.timings.tcp > 0.0);
    assert_eq!(st.stats().connections, 1);
    let mut r = req(&url);
    r.options.keep_alive = Some(false);
    let c = http::send(st.clone(), None, r).await.unwrap();
    assert_ne!(c.body_bytes(), a.body_bytes());
    assert_eq!(header(&c.request.headers, "connection"), Some("close"));
}

#[tokio::test]
async fn stale_pooled_connection_is_retried() {
    // The server answers one request per connection but claims keep-alive, then closes.
    let addr = listen(|mut s| async move {
        let mut buf = vec![0u8; 4096];
        let _ = s.read(&mut buf).await;
        s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok").await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        let _ = s.shutdown().await;
    })
    .await;
    let st = state();
    let url = format!("http://127.0.0.1:{}/", addr.port());
    http::send(st.clone(), None, req(&url)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let r = http::send(st.clone(), None, req(&url)).await.unwrap();
    assert_eq!(r.body_bytes(), b"ok");
}

#[tokio::test]
async fn redirects_methods_and_bodies() {
    let addr = http_server(|g| {
        let t = g.head.target.as_str();
        let code = t.trim_start_matches("/r").parse::<u16>().unwrap_or(0);
        if t.starts_with("/r") {
            return ans(code, &[("Location", "/final")], b"");
        }
        let auth = header(&g.head.headers, "authorization").unwrap_or("-");
        let referer = header(&g.head.headers, "referer").unwrap_or("-");
        ans(200, &[], format!("{} {} {} {}", g.head.method, String::from_utf8_lossy(&g.body), auth, referer).as_bytes())
    })
    .await;
    let st = state();
    let base = format!("http://127.0.0.1:{}", addr.port());
    for (code, expect_method, expect_body) in [(301, "GET", ""), (302, "GET", ""), (303, "GET", ""), (307, "POST", "data"), (308, "POST", "data")] {
        let mut r = req(&format!("{base}/r{code}"));
        r.method = "POST".into();
        r.body = Some(ReqBody::Text { text: "data".into() });
        r.headers = h(&[("Content-Type", "text/plain"), ("Authorization", "Bearer x")]);
        let resp = http::send(st.clone(), None, r).await.unwrap();
        let text = String::from_utf8(resp.body_bytes()).unwrap();
        assert!(text.starts_with(&format!("{expect_method} {expect_body} Bearer x {base}/r{code}")), "{code}: {text}");
        assert_eq!(resp.redirects.len(), 1);
        assert_eq!(resp.redirects[0].status, code);
        assert_eq!(resp.redirects[0].method, "POST");
        assert_eq!(resp.url, format!("{base}/final"));
        assert_eq!(resp.request.method, expect_method);
    }
    // followOriginalMethod keeps POST on 302; removeRefererOnRedirect.
    let mut r = req(&format!("{base}/r302"));
    r.method = "POST".into();
    r.body = Some(ReqBody::Text { text: "data".into() });
    r.options.follow_original_method = Some(true);
    r.options.remove_referer_on_redirect = Some(true);
    let text = String::from_utf8(http::send(st.clone(), None, r).await.unwrap().body_bytes()).unwrap();
    assert_eq!(text, "POST data - -");
    // Not following.
    let mut r = req(&format!("{base}/r301"));
    r.options.follow_redirects = Some(false);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.status, 301);
    assert!(resp.redirects.is_empty());
}

#[tokio::test]
async fn too_many_redirects() {
    let addr = http_server(|g| {
        let n: u32 = g.head.target.trim_start_matches('/').parse().unwrap_or(0);
        ans(302, &[("Location", &format!("/{}", n + 1))], b"")
    })
    .await;
    let mut r = req(&format!("http://127.0.0.1:{}/0", addr.port()));
    r.options.max_redirects = Some(3.0);
    let e = http::send(state(), None, r).await.unwrap_err();
    assert_eq!(e.code, "EPROTO");
    assert!(e.msg.contains("too many redirects"));
}

#[tokio::test]
async fn cross_host_redirect_drops_authorization() {
    // 127.0.0.1 → localhost is another host.
    let addr = http_server(|g| {
        if g.head.target == "/go" {
            let to = format!("http://localhost:{}/land", g.port);
            return ans(302, &[("Location", &to)], b"");
        }
        ans(200, &[], header(&g.head.headers, "authorization").unwrap_or("none").as_bytes())
    })
    .await;
    let st = state();
    let mut r = req(&format!("http://127.0.0.1:{}/go", addr.port()));
    r.headers = h(&[("Authorization", "Basic abc")]);
    let resp = http::send(st.clone(), None, r.clone()).await.unwrap();
    assert_eq!(resp.body_bytes(), b"none");
    assert_eq!(header(&resp.redirects[0].request_headers, "authorization"), Some("Basic abc"));
    r.options.follow_auth_header = Some(true);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.body_bytes(), b"Basic abc");
}

#[tokio::test]
async fn cookies_across_redirects() {
    let addr = http_server(|g| match g.head.target.as_str() {
        "/login" => ans(302, &[("Set-Cookie", "sid=abc; Path=/; HttpOnly"), ("Set-Cookie", "tmp=1; Max-Age=0"), ("Location", "/app/home")], b""),
        "/app/home" => ans(200, &[("Set-Cookie", "pref=dark; Path=/app")], header(&g.head.headers, "cookie").unwrap_or("").as_bytes()),
        _ => ans(404, &[], b""),
    })
    .await;
    let st = state();
    let mut r = req(&format!("http://127.0.0.1:{}/login", addr.port()));
    r.options.cookie_jar = Some(vec![Cookie {
        name: "tmp".into(),
        value: "old".into(),
        domain: "127.0.0.1".into(),
        host_only: true,
        path: "/".into(),
        ..Default::default()
    }]);
    r.headers = h(&[("Cookie", "page=1")]);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(String::from_utf8(resp.body_bytes()).unwrap(), "page=1; sid=abc");
    assert_eq!(resp.set_cookies.len(), 3);
    let jar = resp.cookies.unwrap();
    let names: Vec<&str> = jar.iter().map(|c| c.name.as_str()).collect();
    assert!(names.contains(&"sid") && names.contains(&"pref") && !names.contains(&"tmp"), "{names:?}");
    let sid = jar.iter().find(|c| c.name == "sid").unwrap();
    assert!(sid.http_only && sid.host_only && sid.path == "/");
    // No jar = no cookie handling.
    let r = req(&format!("http://127.0.0.1:{}/login", addr.port()));
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert!(resp.cookies.is_none());
    assert_eq!(resp.body_bytes(), b"");
}

async fn slow_server() -> std::net::SocketAddr {
    listen(|mut s| async move {
        let mut buf = vec![0u8; 4096];
        let _ = s.read(&mut buf).await;
        let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nstart").await;
        tokio::time::sleep(Duration::from_secs(10)).await;
    })
    .await
}

#[tokio::test]
async fn timeout_and_cancel() {
    let addr = slow_server().await;
    let st = state();
    let mut r = req(&format!("http://127.0.0.1:{}/", addr.port()));
    r.options.timeout_ms = Some(300.0);
    let t = std::time::Instant::now();
    let e = http::send(st.clone(), None, r).await.unwrap_err();
    assert_eq!(e.code, "ETIMEDOUT");
    assert!(t.elapsed() < Duration::from_secs(3));

    let mut r = req(&format!("http://127.0.0.1:{}/", addr.port()));
    r.id = "cancel-me".into();
    let st2 = st.clone();
    let task = tokio::spawn(async move { http::send(st2, None, r).await });
    tokio::time::sleep(Duration::from_millis(200)).await;
    http::cancel(&st, "cancel-me");
    let e = task.await.unwrap().unwrap_err();
    assert_eq!(e.code, "ECANCELLED");
    http::cancel(&st, "unknown-id");
}

#[tokio::test]
async fn truncation_and_stream_events() {
    let big = vec![b'x'; 300_000];
    let addr = http_server(move |_| ans(200, &[], &big)).await;
    let st = state();
    let rec = Recorder::default();
    let mut r = req(&format!("http://127.0.0.1:{}/", addr.port()));
    r.id = "big".into();
    r.options.max_response_bytes = Some(1000.0);
    r.options.stream = Some(true);
    let resp = http::send(st.clone(), Some(rec.sink()), r).await.unwrap();
    assert!(resp.truncated);
    assert_eq!(resp.body_size, 1000);
    let chunks = rec.of("http-chunk");
    assert!(!chunks.is_empty());
    let total: usize = chunks.iter().map(|c| crate::net::util::unb64(c["data"].as_str().unwrap()).unwrap().len()).sum();
    assert_eq!(total, 1000);
    let phases: Vec<String> = rec.of("http-progress").iter().map(|p| p["phase"].as_str().unwrap().to_string()).collect();
    for p in ["connect", "send", "wait", "download"] {
        assert!(phases.iter().any(|x| x == p), "{p} missing in {phases:?}");
    }
    // Without truncation: full body.
    let resp = http::send(st.clone(), None, req(&format!("http://127.0.0.1:{}/", addr.port()))).await.unwrap();
    assert!(!resp.truncated);
    assert_eq!(resp.body_size, 300_000);
}

#[tokio::test]
async fn bodies_text_base64_file_multipart() {
    let addr = http_server(|g| {
        let ct = header(&g.head.headers, "content-type").unwrap_or("").to_string();
        let cl = header(&g.head.headers, "content-length").unwrap_or("").to_string();
        let mut out = format!("{ct}|{cl}|").into_bytes();
        out.extend_from_slice(&g.body);
        ans(200, &[], &out)
    })
    .await;
    let st = state();
    let url = format!("http://127.0.0.1:{}/", addr.port());
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("upload data.json");
    std::fs::write(&file, b"{\"a\":1}").unwrap();
    let path = file.to_string_lossy().to_string();

    let mut r = req(&url);
    r.method = "POST".into();
    r.body = Some(ReqBody::Base64 { data: crate::net::util::b64(&[0, 1, 2, 255]) });
    let b = http::send(st.clone(), None, r).await.unwrap().body_bytes();
    assert_eq!(b, [b"|4|".as_slice(), &[0, 1, 2, 255]].concat());

    let mut r = req(&url);
    r.method = "PUT".into();
    r.body = Some(ReqBody::File { path: path.clone() });
    let b = http::send(st.clone(), None, r).await.unwrap().body_bytes();
    assert_eq!(b, b"|7|{\"a\":1}");

    let mut r = req(&url);
    r.method = "POST".into();
    r.body = Some(ReqBody::Multipart {
        boundary: Some("XyZ".into()),
        parts: vec![
            Part { name: "field".into(), value: Some("value 1".into()), ..Default::default() },
            Part { name: "doc".into(), file: Some(path.clone()), ..Default::default() },
            Part { name: "raw".into(), data: Some(crate::net::util::b64(b"bin")), filename: Some("r.bin".into()), ..Default::default() },
        ],
    });
    let text = String::from_utf8(http::send(st.clone(), None, r).await.unwrap().body_bytes()).unwrap();
    let expected_body = "--XyZ\r\nContent-Disposition: form-data; name=\"field\"\r\n\r\nvalue 1\r\n\
--XyZ\r\nContent-Disposition: form-data; name=\"doc\"; filename=\"upload data.json\"\r\nContent-Type: application/json\r\n\r\n{\"a\":1}\r\n\
--XyZ\r\nContent-Disposition: form-data; name=\"raw\"; filename=\"r.bin\"\r\nContent-Type: application/octet-stream\r\n\r\nbin\r\n--XyZ--\r\n";
    assert_eq!(text, format!("multipart/form-data; boundary=XyZ|{}|{expected_body}", expected_body.len()));

    // Chunked upload when the page asks for it.
    let mut r = req(&url);
    r.method = "POST".into();
    r.headers = h(&[("Transfer-Encoding", "chunked")]);
    r.body = Some(ReqBody::Text { text: "chunky".into() });
    let b = http::send(st.clone(), None, r).await.unwrap().body_bytes();
    assert_eq!(b, b"||chunky");

    // A missing file is EIO.
    let mut r = req(&url);
    r.method = "POST".into();
    r.body = Some(ReqBody::File { path: dir.path().join("nope.bin").to_string_lossy().to_string() });
    assert_eq!(http::send(st.clone(), None, r).await.unwrap_err().code, "EIO");
}

#[tokio::test]
async fn errors_refused_notfound_invalid() {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    drop(l);
    let e = http::send(state(), None, req(&format!("http://127.0.0.1:{port}/"))).await.unwrap_err();
    assert_eq!(e.code, "ECONNREFUSED", "{e}");
    let e = http::send(state(), None, req("http://no-such-host.invalid/")).await.unwrap_err();
    assert_eq!(e.code, "ENOTFOUND", "{e}");
    assert_eq!(http::send(state(), None, req("ftp://x/")).await.unwrap_err().code, "EINVAL");
    assert_eq!(http::send(state(), None, req("not a url")).await.unwrap_err().code, "EINVAL");
    let mut r = req("http://127.0.0.1:1/");
    r.method = "GE T".into();
    assert_eq!(http::send(state(), None, r).await.unwrap_err().code, "EINVAL");
}

#[tokio::test]
async fn custom_methods_and_head() {
    let addr = http_server(|g| ans(207, &[("Content-Length", "50")], if g.head.method == "HEAD" { b"" } else { g.head.method.as_bytes() })).await;
    let st = state();
    let mut r = req(&format!("http://127.0.0.1:{}/", addr.port()));
    r.method = "HEAD".into();
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.status, 207);
    assert_eq!(resp.body_size, 0);
    // Connection still usable after HEAD with a Content-Length.
    let addr2 = http_server(|g| ans(200, &[], g.head.method.as_bytes())).await;
    let mut r = req(&format!("http://127.0.0.1:{}/", addr2.port()));
    r.method = "PROPFIND".into();
    assert_eq!(http::send(st.clone(), None, r).await.unwrap().body_bytes(), b"PROPFIND");
}

#[tokio::test]
async fn ntlm_handshake_on_one_connection() {
    let steps = Arc::new(AtomicUsize::new(0));
    let s2 = steps.clone();
    let addr = http_server(move |g| {
        let auth = header(&g.head.headers, "authorization").unwrap_or("");
        if let Some(b) = auth.strip_prefix("NTLM ") {
            let msg = crate::net::util::unb64(b).unwrap();
            match msg[8] {
                1 => {
                    assert_eq!(g.conn_no, 1);
                    s2.fetch_add(1, Ordering::SeqCst);
                    // A type 2 message with a target info block.
                    let mut ch = Vec::new();
                    ch.extend_from_slice(b"NTLMSSP\0");
                    ch.extend_from_slice(&2u32.to_le_bytes());
                    ch.extend_from_slice(&[0, 0, 0, 0, 48, 0, 0, 0]);
                    ch.extend_from_slice(&(crate::net::ntlm::NEGOTIATE_FLAGS | 0x0080_0000).to_le_bytes());
                    ch.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
                    ch.extend_from_slice(&[0; 8]);
                    let info = [2u8, 0, 4, 0, b'D', 0, b'M', 0, 0, 0, 0, 0];
                    ch.extend_from_slice(&(info.len() as u16).to_le_bytes());
                    ch.extend_from_slice(&(info.len() as u16).to_le_bytes());
                    ch.extend_from_slice(&48u32.to_le_bytes());
                    ch.extend_from_slice(&info);
                    let v = format!("NTLM {}", crate::net::util::b64(&ch));
                    return ans(401, &[("WWW-Authenticate", &v)], b"");
                }
                3 => {
                    assert_eq!(g.conn_no, 1);
                    s2.fetch_add(1, Ordering::SeqCst);
                    // user name at the user field
                    let len = u16::from_le_bytes([msg[36], msg[37]]) as usize;
                    let off = u32::from_le_bytes([msg[40], msg[41], msg[42], msg[43]]) as usize;
                    let user: Vec<u16> = msg[off..off + len].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                    return ans(200, &[], format!("hello {}", String::from_utf16(&user).unwrap()).as_bytes());
                }
                _ => {}
            }
        }
        ans(401, &[("WWW-Authenticate", "NTLM"), ("WWW-Authenticate", "Negotiate")], b"denied")
    })
    .await;
    let mut r = req(&format!("http://127.0.0.1:{}/secure", addr.port()));
    r.method = "POST".into();
    r.body = Some(ReqBody::Text { text: "payload".into() });
    r.options.ntlm = Some(NtlmOptions { username: "CORP\\alice".into(), password: "pw".into(), domain: None, workstation: Some("ws1".into()) });
    let resp = http::send(state(), None, r).await.unwrap();
    assert_eq!(resp.status, 200);
    assert_eq!(resp.body_bytes(), b"hello alice");
    assert_eq!(steps.load(Ordering::SeqCst), 2);
    assert!(header(&resp.request.headers, "authorization").unwrap().starts_with("NTLM "));
}

#[tokio::test]
async fn local_address_binding() {
    let addr = http_server(|_| ans(200, &[], b"ok")).await;
    let mut r = req(&format!("http://127.0.0.1:{}/", addr.port()));
    r.options.local_address = Some("127.0.0.1".into());
    assert_eq!(http::send(state(), None, r).await.unwrap().status, 200);
    let mut r = req(&format!("http://127.0.0.1:{}/", addr.port()));
    r.options.local_address = Some("bogus".into());
    assert_eq!(http::send(state(), None, r).await.unwrap_err().code, "EINVAL");
}
