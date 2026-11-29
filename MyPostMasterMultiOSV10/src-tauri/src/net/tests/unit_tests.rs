//! Pure functions: NTLM (MS-NLMP test vectors), cookies (RFC 6265), proxy settings, URLs, patterns, framing.

use crate::net::cookies::{self, Cookie};
use crate::net::proxy::{self, ProxyConfig, ProxyKind, ProxyOptions};
use crate::net::util::{self, host_matches_pattern, Url};
use crate::net::{grpc, ntlm};

fn hex(s: &str) -> Vec<u8> {
    let s: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

#[test]
fn ntlm_ms_nlmp_vectors() {
    // MS-NLMP 4.2.2.1.2 / 4.2.4.
    assert_eq!(ntlm::nt_hash("Password").to_vec(), hex("a4f49c406510bdcab6824ee7c30fd852"));
    let ntowf = ntlm::ntowf_v2("User", "Password", "Domain");
    assert_eq!(ntowf.to_vec(), hex("0c868a403bfd7a93a3001ef22ef02e3f"));
    let server_challenge: [u8; 8] = hex("0123456789abcdef").try_into().unwrap();
    let client_challenge = [0xaau8; 8];
    // AV pairs: MsvAvNbDomainName "Domain", MsvAvNbComputerName "Server", MsvAvEOL.
    let target_info = hex("02000c0044006f006d00610069006e0001000c005300650072007600650072000000 0000");
    let r = ntlm::v2_responses(&ntowf, &server_challenge, &client_challenge, 0, &target_info);
    assert_eq!(r.nt_response[..16].to_vec(), hex("68cd0ab851e51c96aabc927bebef6a1c"));
    assert_eq!(r.lm_response, hex("86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa"));
    assert_eq!(r.session_base_key.to_vec(), hex("8de40ccadbc14a82f15cb0ad0de95ca3"));

    let t1 = ntlm::negotiate_message();
    assert_eq!(&t1[..8], b"NTLMSSP\0");
    assert_eq!(t1[8], 1);
    assert_eq!(t1.len(), 32);

    // A challenge round trip through the parser and the type 3 layout.
    let mut ch = Vec::new();
    ch.extend_from_slice(b"NTLMSSP\0");
    ch.extend_from_slice(&2u32.to_le_bytes());
    ch.extend_from_slice(&[12, 0, 12, 0, 48, 0, 0, 0]);
    ch.extend_from_slice(&0xe28a_8233u32.to_le_bytes());
    ch.extend_from_slice(&server_challenge);
    ch.extend_from_slice(&[0; 8]);
    ch.extend_from_slice(&(target_info.len() as u16).to_le_bytes());
    ch.extend_from_slice(&(target_info.len() as u16).to_le_bytes());
    ch.extend_from_slice(&60u32.to_le_bytes());
    ch.extend_from_slice(&util::random_bytes(12));
    ch.extend_from_slice(&target_info);
    let parsed = ntlm::parse_challenge(&ch).unwrap();
    assert_eq!(parsed.server_challenge, server_challenge);
    assert_eq!(parsed.target_info, target_info);
    let creds = ntlm::Credentials { username: "User".into(), password: "Password".into(), domain: "Domain".into(), workstation: "COMPUTER".into() };
    let t3 = ntlm::authenticate_message(&creds, &parsed, client_challenge, Some(0));
    assert_eq!(&t3[..8], b"NTLMSSP\0");
    assert_eq!(t3[8], 3);
    let field = |at: usize| {
        let len = u16::from_le_bytes([t3[at], t3[at + 1]]) as usize;
        let off = u32::from_le_bytes(t3[at + 4..at + 8].try_into().unwrap()) as usize;
        t3[off..off + len].to_vec()
    };
    assert_eq!(field(12), r.lm_response);
    assert_eq!(field(20), r.nt_response);
    assert_eq!(field(36), "User".encode_utf16().flat_map(|u| u.to_le_bytes()).collect::<Vec<u8>>());
    assert!(ntlm::parse_challenge(b"garbage").is_none());
    // With a server timestamp the LM response is zeros.
    let mut info = vec![7u8, 0, 8, 0];
    info.extend_from_slice(&123456789u64.to_le_bytes());
    info.extend_from_slice(&[0, 0, 0, 0]);
    assert_eq!(ntlm::target_info_timestamp(&info), Some(123456789));
}

#[test]
fn ntlm_domain_from_user_name() {
    let c = crate::net::http::ntlm_credentials(&crate::net::http::NtlmOptions { username: "CORP\\bob".into(), password: "x".into(), domain: None, workstation: Some("pc".into()) });
    assert_eq!((c.domain.as_str(), c.username.as_str(), c.workstation.as_str()), ("CORP", "bob", "PC"));
}

fn url(s: &str) -> Url {
    Url::parse(s).unwrap()
}

#[test]
fn cookie_parsing_and_matching() {
    let now = 1_700_000_000_000.0;
    let u = url("https://www.example.com/docs/page.html");
    let c = cookies::parse_set_cookie("a=1; Domain=.example.com; Path=/; Secure; HttpOnly; SameSite=lax", &u, now).unwrap();
    assert_eq!((c.domain.as_str(), c.host_only, c.path.as_str(), c.secure, c.http_only), ("example.com", false, "/", true, true));
    assert_eq!(c.same_site.as_deref(), Some("Lax"));
    let d = cookies::parse_set_cookie("b=2", &u, now).unwrap();
    assert!(d.host_only);
    assert_eq!(d.path, "/docs");
    assert!(d.expires.is_none());
    // Another domain may not be set.
    assert!(cookies::parse_set_cookie("x=1; Domain=other.com", &u, now).is_none());
    assert!(cookies::parse_set_cookie("=nameless", &u, now).is_none());
    // Max-Age wins over Expires.
    let e = cookies::parse_set_cookie("e=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT; Max-Age=60", &u, now).unwrap();
    assert_eq!(e.expires, Some(now + 60_000.0));
    let old = cookies::parse_set_cookie("o=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT", &u, now).unwrap();
    assert_eq!(old.expires, Some(1445412480000.0));
    assert_eq!(cookies::parse_cookie_date("Sunday, 06-Nov-94 08:49:37 GMT"), Some(784111777000.0));
    assert_eq!(cookies::parse_cookie_date("Sun Nov  6 08:49:37 1994"), Some(784111777000.0));
    // Secure from plain http is refused.
    assert!(cookies::parse_set_cookie("s=1; Secure", &url("http://example.com/"), now).is_none());

    let mut jar: Vec<Cookie> = Vec::new();
    cookies::store(&mut jar, c, now);
    cookies::store(&mut jar, d, now);
    cookies::store(&mut jar, old, now); // already expired: not stored
    cookies::store(&mut jar, cookies::parse_set_cookie("deep=3; Path=/docs/page.html", &u, now).unwrap(), now);
    assert_eq!(jar.len(), 3);
    assert_eq!(cookies::header_for(&jar, &url("https://www.example.com/docs/page.html"), now), "deep=3; b=2; a=1");
    assert_eq!(cookies::header_for(&jar, &url("https://api.example.com/docs"), now), "a=1");
    assert_eq!(cookies::header_for(&jar, &url("http://www.example.com/docs"), now), "b=2");
    assert_eq!(cookies::header_for(&jar, &url("https://www.example.com/docsx"), now), "a=1");
    assert_eq!(cookies::header_for(&jar, &url("https://notexample.com/"), now), "");
    // Replacing and deleting.
    cookies::store(&mut jar, cookies::parse_set_cookie("b=changed", &u, now).unwrap(), now);
    assert_eq!(jar.iter().filter(|c| c.name == "b").count(), 1);
    cookies::store(&mut jar, cookies::parse_set_cookie("b=gone; Max-Age=0", &u, now).unwrap(), now);
    assert!(jar.iter().all(|c| c.name != "b"));
    assert!(cookies::path_match("/docs/x", "/docs") && cookies::path_match("/docs", "/docs") && !cookies::path_match("/docsx", "/docs"));
    assert!(cookies::domain_match("a.b.example.com", "example.com") && !cookies::domain_match("1.2.3.4", "2.3.4"));
}

#[test]
fn proxy_settings_parsing() {
    let p = proxy::parse_windows_proxy("http=proxy.corp:8080;https=secure.corp:8443;socks=s:1080", "*.local;10.*;<local>");
    assert_eq!(p.http.as_deref(), Some("http://proxy.corp:8080"));
    assert_eq!(p.https.as_deref(), Some("http://secure.corp:8443"));
    assert_eq!(p.no_proxy, vec!["*.local", "10.*", "<local>"]);
    assert_eq!(p.source, "registry");
    let p = proxy::parse_windows_proxy("proxy:3128", "");
    assert_eq!((p.http.as_deref(), p.https.as_deref()), (Some("http://proxy:3128"), Some("http://proxy:3128")));
    let p = proxy::parse_windows_proxy("socks=s:1080", "");
    assert_eq!(p.http.as_deref(), Some("socks5://s:1080"));

    let env = |n: &str| match n {
        "https_proxy" => Some("http://sec:1".to_string()),
        "HTTP_PROXY" => Some("http://plain:2".to_string()),
        "no_proxy" => Some("localhost, .internal ,10.0.0.1".to_string()),
        _ => None,
    };
    let p = proxy::proxy_from_env(env).unwrap();
    assert_eq!((p.http.as_deref(), p.https.as_deref()), (Some("http://plain:2"), Some("http://sec:1")));
    assert_eq!(p.no_proxy, vec!["localhost", ".internal", "10.0.0.1"]);
    assert!(proxy::proxy_from_env(|_| None).is_none());

    let c = ProxyConfig::parse("socks5h://us%40er:p%3Ass@10.0.0.1", None, None).unwrap();
    assert_eq!(c, ProxyConfig { kind: ProxyKind::Socks5h, host: "10.0.0.1".into(), port: 1080, auth: Some(("us@er".into(), "p:ss".into())) });
    let c = ProxyConfig::parse("proxy:8888", Some("u"), Some("p")).unwrap();
    assert_eq!((c.kind, c.port, c.basic_auth().unwrap()), (ProxyKind::Http, 8888, format!("Basic {}", util::b64(b"u:p"))));
    assert_eq!(ProxyConfig::parse("ftp://x:1", None, None).unwrap_err().code, "EPROXY");

    let o = ProxyOptions { url: "http://p:1".into(), bypass: Some(vec!["*.example.com".into(), "localhost:8080".into()]), ..Default::default() };
    assert!(proxy::resolve(Some(&o), false, &url("http://a.example.com/")).unwrap().is_none());
    assert!(proxy::resolve(Some(&o), false, &url("http://localhost:8080/")).unwrap().is_none());
    assert!(proxy::resolve(Some(&o), false, &url("http://localhost:9090/")).unwrap().is_some());
    assert!(proxy::resolve(None, false, &url("http://x/")).unwrap().is_none());
    let sys = proxy::system_proxy();
    assert!(["env", "registry", "none"].contains(&sys.source.as_str()));
}

#[test]
fn host_patterns() {
    assert!(host_matches_pattern("localhost", 80, "localhost"));
    assert!(host_matches_pattern("127.0.0.1", 80, "127.0.0.1"));
    assert!(host_matches_pattern("api.example.com", 443, "*.example.com"));
    assert!(host_matches_pattern("api.example.com", 443, ".example.com"));
    assert!(host_matches_pattern("example.com", 443, "example.com"));
    assert!(host_matches_pattern("a.example.com", 443, "example.com"));
    assert!(!host_matches_pattern("badexample.com", 443, "example.com"));
    assert!(host_matches_pattern("example.com", 8080, "example.com:8080"));
    assert!(!host_matches_pattern("example.com", 80, "example.com:8080"));
    assert!(host_matches_pattern("10.1.2.3", 80, "10.*"));
    assert!(host_matches_pattern("intranet", 80, "<local>"));
    assert!(!host_matches_pattern("intra.net", 80, "<local>"));
    assert!(host_matches_pattern("anything", 1, "*"));
    assert!(!host_matches_pattern("x", 1, ""));
}

#[test]
fn urls_split_and_join() {
    let u = url("HTTP://User:Pw@Example.COM:8080/a/b/c?x=%20y#frag");
    assert_eq!((u.scheme.as_str(), u.host.as_str(), u.port, u.path_query.as_str()), ("http", "example.com", 8080, "/a/b/c?x=%20y"));
    assert_eq!(u.userinfo.as_deref(), Some("User:Pw"));
    assert_eq!(u.fragment.as_deref(), Some("frag"));
    assert_eq!(u.host_header(), "example.com:8080");
    let v6 = url("https://[::1]/x");
    assert_eq!((v6.host.as_str(), v6.port, v6.host_header()), ("::1", 443, "[::1]".to_string()));
    assert_eq!(url("http://h?q=1").path_query, "/?q=1");
    assert!(Url::parse("http://").is_err() && Url::parse("x").is_err() && Url::parse("http://h:99999/").is_err());
    let base = url("http://h/a/b/c?q");
    assert_eq!(base.join("d").unwrap().full(), "http://h/a/b/d");
    assert_eq!(base.join("../d?x").unwrap().full(), "http://h/a/d?x");
    assert_eq!(base.join("/root").unwrap().full(), "http://h/root");
    assert_eq!(base.join("?only").unwrap().full(), "http://h/a/b/c?only");
    assert_eq!(base.join("//other:81/p").unwrap().full(), "http://other:81/p");
    assert_eq!(base.join("https://x.y/z").unwrap().full(), "https://x.y/z");
    assert_eq!(base.join("./").unwrap().full(), "http://h/a/b/");
    assert_eq!(util::percent_decode("a%20b%zz%41"), "a b%zzA");
}

#[test]
fn file_info_and_mime() {
    let dir = tempfile::tempdir().unwrap();
    let f = dir.path().join("photo.JPG");
    std::fs::write(&f, b"1234").unwrap();
    let p = f.to_string_lossy().to_string();
    let missing = dir.path().join("none.txt").to_string_lossy().to_string();
    let info = util::file_info(&[p.clone(), missing, dir.path().to_string_lossy().to_string()]);
    assert_eq!((info[0].exists, info[0].is_file, info[0].size, info[0].name.as_str(), info[0].mime.as_str()), (true, true, 4, "photo.JPG", "image/jpeg"));
    assert!(!info[1].exists);
    assert!(info[2].exists && !info[2].is_file);
    assert_eq!(util::base_name("C:\\Users\\me\\file.bin"), "file.bin");
    assert_eq!(util::mime_for("x.unknownext"), "application/octet-stream");
}

#[test]
fn grpc_framing_and_status_mapping() {
    let f = grpc::frame(b"abc", false).unwrap();
    assert_eq!(&f[..], &[0, 0, 0, 0, 3, b'a', b'b', b'c']);
    let mut buf = bytes::BytesMut::from(&f[..2]);
    assert_eq!(grpc::deframe(&mut buf, 100, None).unwrap(), None);
    buf.extend_from_slice(&f[2..]);
    buf.extend_from_slice(&grpc::frame(b"zz", true).unwrap());
    assert_eq!(grpc::deframe(&mut buf, 100, None).unwrap(), Some(b"abc".to_vec()));
    assert_eq!(grpc::deframe(&mut buf, 100, Some("gzip")).unwrap(), Some(b"zz".to_vec()));
    assert!(buf.is_empty());
    let mut big = bytes::BytesMut::from(&grpc::frame(&[0u8; 50], false).unwrap()[..]);
    assert_eq!(grpc::deframe(&mut big, 10, None).unwrap_err().0, 8);
    assert_eq!((grpc::http_to_grpc(401), grpc::http_to_grpc(503), grpc::http_to_grpc(500)), (16, 14, 2));
}

#[test]
fn decoders_handle_encodings() {
    use std::io::Write;
    let data = b"decode me ".repeat(100);
    let mut raw = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    raw.write_all(&data).unwrap();
    let raw = raw.finish().unwrap();
    let mut c = crate::net::decode::Collector::new("x", None, false, true, Some("deflate"), 1 << 20, None);
    for chunk in raw.chunks(7) {
        c.push(chunk);
    }
    c.finish();
    assert_eq!(c.body, data);
    let mut bad = crate::net::decode::Collector::new("x", None, false, true, Some("gzip"), 1 << 20, None);
    bad.push(b"not gzip at all");
    bad.finish();
    assert_eq!(bad.body, b"not gzip at all");
    assert!(bad.decode_error.is_some());
    let mut unknown = crate::net::decode::Collector::new("x", None, false, true, Some("compress"), 1 << 20, None);
    unknown.push(b"as is");
    unknown.finish();
    assert_eq!(unknown.body, b"as is");
    assert!(crate::net::decode::decoders_for(Some("gzip, br")).unwrap().len() == 2);
}

#[test]
fn errors_format_code_colon_message() {
    let e = util::err("ECERT", "bad");
    assert_eq!(String::from(e), "ECERT: bad");
}

#[test]
fn page_json_shapes_deserialize() {
    let req: crate::net::http::HttpRequest = serde_json::from_value(serde_json::json!({
        "id": "r1", "method": "POST", "url": "https://x/",
        "headers": [["A", "1"], ["A", "2"]],
        "body": { "kind": "multipart", "parts": [{ "name": "f", "file": "C:\\data\\a.txt", "contentType": "text/plain" }] },
        "options": {
            "timeoutMs": 5000, "followRedirects": false, "maxRedirects": 3, "httpVersion": "http2", "verifyTls": false,
            "caCertPaths": ["C:\\ca.pem"], "clientCert": { "pfxPath": "c.pfx", "passphrase": "p" }, "tlsMinVersion": "1.2",
            "proxy": { "url": "socks5://h:1", "bypass": ["localhost"] }, "useSystemProxy": true, "decompress": null,
            "cookieJar": [{ "name": "a", "value": "b", "domain": "x", "hostOnly": true, "path": "/", "expires": null, "httpOnly": false, "secure": false, "sameSite": null }],
            "stream": true, "ntlm": { "username": "u", "password": "p" }, "keepAlive": false, "maxResponseBytes": 1024
        }
    }))
    .unwrap();
    assert_eq!(req.headers.len(), 2);
    assert_eq!(req.options.timeout_ms, Some(5000.0));
    assert_eq!(req.options.tls.verify_tls, Some(false));
    assert_eq!(req.options.tls.client_cert.as_ref().unwrap().pfx_path.as_deref(), Some("c.pfx"));
    assert_eq!(req.options.proxy.as_ref().unwrap().bypass.as_ref().unwrap()[0], "localhost");
    assert_eq!(req.options.cookie_jar.as_ref().unwrap()[0].host_only, true);
    assert!(matches!(req.body, Some(crate::net::body::ReqBody::Multipart { .. })));
    let r2: crate::net::http::HttpRequest = serde_json::from_value(serde_json::json!({ "id": "r2", "method": "GET", "url": "http://x/", "headers": [], "body": null, "options": {} })).unwrap();
    assert!(r2.body.is_none());
    let w: crate::net::ws::WsOptions = serde_json::from_value(serde_json::json!({ "verifyTls": false, "timeoutMs": 10, "maxMessageBytes": 100 })).unwrap();
    assert_eq!((w.tls.verify_tls, w.timeout_ms), (Some(false), Some(10.0)));
    let s = serde_json::to_value(crate::net::NetState::default().stats()).unwrap();
    assert_eq!(s, serde_json::json!({ "connections": 0, "websockets": 0, "sockets": 0, "grpcCalls": 0, "mocks": 0, "proxies": 0 }));
}
