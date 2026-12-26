//! The page's server passes requests on as they are.
use net::http::{Request, Response};
use std::sync::Arc;
use std::time::Duration;

#[test]
fn requests_go_through() {
    let back = net::http::start("127.0.0.1", 0, Arc::new(|r: Request| Response::new(if r.path == "api/no" { 403 } else { 200 }, "application/json", format!("{} {} {} {} {}", r.method, r.path, r.q("text"), r.header("authorization"), String::from_utf8_lossy(&r.body))))).unwrap();
    let files: web::Files = Arc::new(|p| (p == "index.html").then(|| b"page".to_vec()));
    let front = web::start("127.0.0.1", 0, &format!("http://127.0.0.1:{}/", back.port), files.clone()).unwrap();
    let ask = |m: &str, p: &str, b: &str| net::client::ask(m, &format!("http://127.0.0.1:{}/{p}", front.port), &[("Authorization", "Bearer t")], b.as_bytes(), Duration::from_secs(5), false).unwrap();
    for (m, b) in [("GET", ""), ("POST", "{}"), ("PUT", "{1}"), ("DELETE", "")] {
        assert_eq!(ask(m, "api/people/1?text=%EA%B9%80%26a%3Db", b).text(), format!("{m} api/people/1 김&a=b Bearer t {b}"));
    }
    assert_eq!((ask("GET", "api/no", "").status, ask("GET", "", "").text(), ask("GET", "none", "").status, ask("POST", "", "x").status), (403, "page".into(), 404, 405));
    let alone = web::start("127.0.0.1", 0, "http://127.0.0.1:9", files).unwrap();
    let r = net::client::ask("GET", &format!("http://127.0.0.1:{}/api/x", alone.port), &[], &[], Duration::from_secs(20), false).unwrap();
    assert_eq!((r.status, r.text().contains("no-server")), (502, true));
}
