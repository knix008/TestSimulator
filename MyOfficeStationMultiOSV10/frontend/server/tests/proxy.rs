//! The page's server passes requests on as they are.
use net::client::Trust;
use net::http::{Request, Response};
use std::sync::Arc;
use std::time::Duration;

#[test]
fn requests_go_through() {
    let back = net::http::start("127.0.0.1", 0, Arc::new(|r: Request| Response::new(if r.path == "api/no" { 403 } else { 200 }, "application/json", format!("{} {} {} {} {}", r.method, r.path, r.q("text"), r.header("authorization"), String::from_utf8_lossy(&r.body))))).unwrap();
    let files: web::Files = Arc::new(|p| (p == "index.html").then(|| b"page".to_vec()));
    let front = web::start("127.0.0.1", 0, &format!("http://127.0.0.1:{}/", back.port), Trust::System, None, files.clone()).unwrap();
    let ask = |m: &str, p: &str, b: &str| net::client::ask(m, &format!("http://127.0.0.1:{}/{p}", front.port), &[("Authorization", "Bearer t")], b.as_bytes(), Duration::from_secs(5), false).unwrap();
    for (m, b) in [("GET", ""), ("POST", "{}"), ("PUT", "{1}"), ("DELETE", "")] {
        assert_eq!(ask(m, "api/people/1?text=%EA%B9%80%26a%3Db", b).text(), format!("{m} api/people/1 김&a=b Bearer t {b}"));
    }
    assert_eq!((ask("GET", "api/no", "").status, ask("GET", "", "").text(), ask("GET", "none", "").status, ask("POST", "", "x").status), (403, "page".into(), 404, 405));
    let alone = web::start("127.0.0.1", 0, "http://127.0.0.1:9", Trust::System, None, files).unwrap();
    let r = net::client::ask("GET", &format!("http://127.0.0.1:{}/api/x", alone.port), &[], &[], Duration::from_secs(20), false).unwrap();
    assert_eq!((r.status, r.text().contains("no-server")), (502, true));
}

/// Browser to page to server, both ways encrypted, each with a certificate it made itself.
#[test]
fn encrypted_all_the_way() {
    let theirs = net::tls::Identity::make().unwrap();
    let secure = Arc::new(std::sync::RwLock::new(net::tls::Secure { config: Some(theirs.config().unwrap()), only: true, near: false }));
    let back = net::http::start_secure("127.0.0.1", 0, Arc::new(|r: Request| Response::text(200, format!("got {}", r.path))), secure).unwrap();
    let d = tempfile::tempdir().unwrap();
    let mine = web::identity(d.path()).unwrap();
    assert_eq!(web::identity(d.path()).unwrap().key, mine.key, "kept for the next start");
    let files: web::Files = Arc::new(|_| None);
    let server = format!("https://127.0.0.1:{}", back.port);
    let get = |port: u16, trust: &Trust| net::client::ask_trusting("GET", &format!("https://127.0.0.1:{port}/api/x"), &[], &[], Duration::from_secs(20), trust);
    let front = web::start("127.0.0.1", 0, &server, Trust::Only(theirs.certificate.clone()), Some(&mine), files.clone()).unwrap();
    let known = Trust::Only(mine.certificate.clone());
    assert_eq!(get(front.port, &known).unwrap().text(), "got api/x");
    assert!(get(front.port, &Trust::System).is_err());
    assert!(!net::client::ask("GET", &format!("http://127.0.0.1:{}/api/x", front.port), &[], &[], Duration::from_secs(5), false).is_ok_and(|r| r.status == 200));
    // A server nobody told it to trust is not asked.
    let wary = web::start("127.0.0.1", 0, &server, Trust::System, Some(&mine), files).unwrap();
    assert_eq!(get(wary.port, &known).unwrap().status, 502);
}
