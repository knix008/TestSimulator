//! Whole scans against things made for the purpose: a careless web site, open ports, a careless
//! project. Nothing outside this computer is contacted (lookup "off").
use seccore::engine::Engine;
use seccore::model::Target;
use seccore::{api, scan};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::sync::Arc;
use tiny_http::{Header, Response, Server};

fn engine() -> (tempfile::TempDir, Arc<Engine>) {
    let d = tempfile::tempdir().unwrap();
    let e = Engine::open(d.path(), false, false).unwrap();
    e.change_settings(&json!({ "lookup": "off", "language": "en" })).unwrap();
    (d, e)
}
fn go(e: &Arc<Engine>, t: Value) -> (i64, BTreeSet<String>) {
    let t: Target = serde_json::from_value(t).unwrap();
    let id = scan::run_now(e, t).unwrap();
    let v = api::call(e, "scan", &json!({ "id": id })).unwrap();
    assert_eq!(v["scan"]["state"], "done", "{}", v["scan"]);
    (id, v["findings"].as_array().unwrap().iter().map(|f| f["rule"].as_str().unwrap().to_string()).collect())
}

fn decode(t: &str) -> String {
    let b = t.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' { out.push(u8::from_str_radix(&t[i + 1..i + 3], 16).unwrap()); i += 3 } else { out.push(b[i]); i += 1 }
    }
    String::from_utf8(out).unwrap()
}
/// `careful`: the same site written properly.
fn site(careful: bool) -> String {
    let s = Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://{}", s.server_addr());
    std::thread::spawn(move || {
        for r in s.incoming_requests() {
            let whole = r.url().to_string();
            let (path, query) = whole.split_once('?').unwrap_or((&whole, ""));
            let q = query.split('&').next().unwrap_or("").split_once('=').map(|p| decode(p.1)).unwrap_or_default();
            let safe = q.replace('&', "&amp;").replace('<', "&lt;");
            let mut heads: Vec<(String, String)> = vec![("content-type".into(), "text/html".into())];
            let (mut code, body): (u16, String) = match (path, careful) {
                ("/", _) => (200, "<h1>Shop</h1><a href='/search?q=a'>s</a><a href='/item?id=1'>i</a><a href='/file?name=a.txt'>f</a><a href='/go?to=/'>g</a><a href='/hello?name=x'>h</a><a href='/logout'>out</a>".into()),
                ("/search", false) => (200, format!("<p>Results for {q}</p>")),
                ("/search", true) | ("/hello", true) => (200, format!("<p>Results for {safe}</p>")),
                ("/hello", false) => (200, format!("<p>Hello {}</p>", safe.replace("{{913*731}}", "667403"))),
                ("/item", false) if q.contains('"') => (500, "You have an error in your SQL syntax; check the manual".into()),
                ("/item", _) => (200, if q == "1" { "<p>A red bicycle with a bell and lights</p>".into() } else { "<p>nothing</p>".into() }),
                ("/file", false) if q.ends_with("etc/passwd") => (200, "root:x:0:0:root:/root:/bin/sh".into()),
                ("/file", _) => (200, "<p>text</p>".into()),
                ("/go", false) => { heads.push(("location".into(), q.clone())); (302, String::new()) }
                ("/go", true) => { heads.push(("location".into(), "/".into())); (302, String::new()) }
                ("/.env", false) => { heads[0].1 = "text/plain".into(); (200, "DB_PASSWORD=hunter2hunter2\n".into()) }
                ("/.git/HEAD", false) => { heads[0].1 = "text/plain".into(); (200, "ref: refs/heads/main\n".into()) }
                ("/logout", _) => panic!("a scan must not log out"),
                _ => (404, "<h1>Not found</h1>".into()),
            };
            if r.method().to_string() == "TRACE" { code = 405 }
            if careful {
                heads.extend([("content-security-policy", "default-src 'self'; frame-ancestors 'none'"), ("x-content-type-options", "nosniff"), ("referrer-policy", "no-referrer")].map(|(a, b)| (a.into(), b.into())));
            }
            let mut a = Response::from_string(body).with_status_code(code);
            for (k, v) in heads { if let Ok(h) = Header::from_bytes(k, v) { a = a.with_header(h) } }
            let _ = r.respond(a);
        }
    });
    url
}

#[test]
fn a_careless_site_shows_its_faults_and_a_careful_one_none() {
    let (_d, e) = engine();
    let all = |url: &str| json!({ "name": "s", "kind": "web", "address": url, "authorized": true, "options": { "active": true } });
    let (id, got) = go(&e, all(&site(false)));
    for r in ["web.no-https", "web.csp", "web.frame", "web.exposed-env", "web.exposed-repo", "web.xss", "web.sqli-error", "web.traversal", "web.redirect", "web.ssti"] { assert!(got.contains(r), "{r} not in {got:?}") }
    let v = api::call(&e, "scan", &json!({ "id": id })).unwrap();
    assert!(!v.to_string().contains("hunter2hunter2"), "a secret in the results");
    let k = api::call(&e, "compliance", &json!({ "scan": id, "standard": "kisa-web" })).unwrap();
    let state = |c: &str| k[0]["controls"].as_array().unwrap().iter().find(|x| x["code"] == c).unwrap()["state"].clone();
    assert_eq!([state("CI-02"), state("CI-06"), state("CI-09")], ["fail", "fail", "manual"]);

    let (_, got) = go(&e, all(&site(true)));
    assert_eq!(got.into_iter().collect::<Vec<_>>(), ["web.no-https"]);
    // Without the permission only the safe part.
    let (id, got) = go(&e, json!({ "name": "s", "kind": "web", "address": site(false), "options": { "active": true } }));
    assert!(!got.contains("web.xss") && got.contains("web.exposed-env"));
    assert!(api::call(&e, "scan", &json!({ "id": id })).unwrap()["scan"]["notes"].to_string().contains("passive-only"));
    e.close();
}

#[test]
fn an_open_database_is_found_on_the_network() {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || for mut c in l.incoming().flatten() {
        std::thread::spawn(move || {
            let mut b = [0; 512];
            let _ = c.set_read_timeout(Some(std::time::Duration::from_secs(4)));
            let _ = c.write_all(b"220 (vsFTPd 2.3.4)\r\n");
            while c.read(&mut b).unwrap_or(0) > 0 { let _ = c.write_all(b"530 Please login.\r\n"); }
        });
    });
    let (_d, e) = engine();
    let (id, got) = go(&e, json!({ "name": "n", "kind": "network", "address": "127.0.0.1", "options": { "ports": port.to_string() } }));
    assert!(got.contains("net.ftp-plain"), "{got:?}");
    let v = api::call(&e, "scan", &json!({ "id": id })).unwrap();
    assert!(v["assets"].as_array().unwrap().iter().any(|a| a["kind"] == "port" && a["version"] == "vsftpd 2.3.4"));
    let e2 = scan::run_now(&e, serde_json::from_value(json!({ "name": "n", "kind": "network", "address": "8.8.8.8" })).unwrap()).unwrap_err();
    assert_eq!(e2.code, "not-authorized");
    e.close();
}

#[test]
fn judging_comparing_and_undoing() {
    let (_d, e) = engine();
    let p = tempfile::tempdir().unwrap();
    std::fs::write(p.path().join("a.py"), "import os\nos.system('rm ' + name)\nx = eval(data)\n").unwrap();
    std::fs::create_dir(p.path().join("node_modules")).unwrap();
    std::fs::write(p.path().join("node_modules/x.js"), "eval(x)\n").unwrap();
    let t = api::call(&e, "saveTarget", &json!({ "target": { "name": "p", "kind": "source", "address": p.path() } })).unwrap();
    let mut t2 = t.clone();
    t2["lastScan"] = Value::Null;
    let (first, got) = go(&e, t2.clone());
    assert_eq!(got.len(), 2, "{got:?}");
    std::fs::write(p.path().join("a.py"), "import os\n\nx = eval(data)\npickle.loads(b)\n").unwrap();
    let (second, _) = go(&e, t2);
    let c = api::call(&e, "compare", &json!({ "old": first, "new": second })).unwrap();
    let size = |k: &str| c[k].as_array().unwrap().len();
    assert_eq!([size("new"), size("gone"), size("same")], [1, 1, 1]);
    let id = c["same"][0]["id"].clone();
    let before = api::call(&e, "judge", &json!({ "ids": [id], "status": "accepted", "note": "known" })).unwrap();
    let status = |e: &Arc<Engine>| api::call(e, "scan", &json!({ "id": second })).unwrap()["findings"].as_array().unwrap().iter().find(|f| f["id"] == id).unwrap()["status"].clone();
    assert_eq!(status(&e), "accepted");
    api::call(&e, "judge", &json!({ "list": before["before"] })).unwrap();
    assert_eq!(status(&e), "open");
    api::call(&e, "deleteScans", &json!({ "ids": [first] })).unwrap();
    assert!(api::call(&e, "scan", &json!({ "id": first })).is_err());
    e.close();
}

#[test]
fn a_connection_loses_its_key_when_its_address_changes() {
    let (_d, e) = engine();
    let save = |p: Value, key: Option<&str>| { let mut a = json!({ "provider": p }); if let Some(k) = key { a["key"] = json!(k) } api::call(&e, "aiSave", &a).unwrap() };
    let v = save(json!({ "kind": "openai", "name": "a", "url": "https://a.example/v1", "model": "m" }), Some("K"));
    let id = v["id"].clone();
    assert_eq!(v["ai"]["list"][0]["hasKey"], true);
    assert_eq!(save(json!({ "id": id, "kind": "openai", "name": "b", "url": "https://a.example/v2", "model": "m" }), None)["ai"]["list"][0]["hasKey"], true);
    assert_eq!(save(json!({ "id": id, "kind": "openai", "name": "b", "url": "https://evil.example/v1", "model": "m" }), None)["ai"]["list"][0]["hasKey"], false);
    assert_eq!(api::call(&e, "aiUse", &json!({ "id": id })).unwrap()["chosen"], id);
    assert_eq!(api::call(&e, "aiDelete", &json!({ "id": id })).unwrap()["chosen"], "");
    e.close();
}

#[test]
fn this_computer_is_looked_at_without_changing_it() {
    let (_d, e) = engine();
    let (id, _) = go(&e, json!({ "name": "me", "kind": "host", "address": "", "options": { "updates": false } }));
    let v = api::call(&e, "scan", &json!({ "id": id })).unwrap();
    assert!(v["assets"].as_array().unwrap().iter().any(|a| a["kind"] == "system"));
    assert!(v["passed"].as_array().unwrap().len() + v["findings"].as_array().unwrap().len() > 15);
    if std::env::var("SHOW").is_ok() {
        for f in v["findings"].as_array().unwrap() { println!("{} {} {}", f["severity"], f["rule"], f["evidence"]) }
        println!("notes {}\npassed {}", v["scan"]["notes"], v["passed"].as_array().unwrap().iter().map(|p| p["rule"].as_str().unwrap()).collect::<Vec<_>>().join(" "));
    }
    e.close();
}
