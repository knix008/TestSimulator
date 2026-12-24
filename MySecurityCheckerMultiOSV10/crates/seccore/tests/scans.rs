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
const FRONT: &str = "<h1>Shop</h1><a href='/search?q=a'>s</a><a href='/item?id=1'>i</a><a href='/file?name=a.txt'>f</a><a href='/go?to=/'>g</a><a href='/hello?name=x'>h</a><a href='/logout'>out</a><a href='/ping?host=a'>p</a><a href='/feed.xml'>x</a><a href='/view?url=/'>v</a><a href='/login'>l</a><script src='/app.js'></script>";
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
                ("/", _) => (200, FRONT.into()),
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
                ("/ping", false) if q.contains("echo zq$((913*731))") => (200, "<p>pong zq667403</p>".into()),
                ("/ping", _) => (200, "<p>pong</p>".into()),
                ("/feed.xml", _) => { heads[0].1 = "text/xml".into(); (200, if !careful && r.method().to_string() == "POST" { "<a>zq667403zq</a>".into() } else { "<a>1</a>".into() }) }
                ("/view", false) if q.starts_with("http://127.") => (200, FRONT.into()),
                ("/view", _) => (200, "<p>nothing to see</p>".into()),
                ("/login", _) => {
                    heads.push(("cache-control".into(), "no-store".into()));
                    if careful && r.method().to_string() == "POST" { (429, "<p>Too many attempts</p>".into()) } else { (200, "<form method=post action=/login><input type=hidden name=csrf value=1><input name=user><input type=password name=pw></form>".into()) }
                }
                ("/admin", false) => (200, "<form method=post action=/admin><input type=password name=pw></form>".into()),
                ("/app.js", _) => { heads[0].1 = "text/javascript".into(); (200, if careful { "let a = 1;".into() } else { "let a = 1;\n//# sourceMappingURL=app.js.map".into() }) }
                ("/app.js.map", false) => { heads[0].1 = "application/json".into(); (200, r#"{"version":3,"sources":["a.ts"],"mappings":""}"#.into()) }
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
    for r in ["web.no-https", "web.csp", "web.frame", "web.exposed-env", "web.exposed-repo", "web.xss", "web.sqli-error", "web.traversal", "web.redirect", "web.ssti", "web.command", "web.xxe", "web.ssrf", "web.login-unlimited", "web.admin-page", "web.source-map"] { assert!(got.contains(r), "{r} not in {got:?}") }
    let v = api::call(&e, "scan", &json!({ "id": id })).unwrap();
    assert!(!v.to_string().contains("hunter2hunter2"), "a secret in the results");
    let k = api::call(&e, "compliance", &json!({ "scan": id, "standard": "kisa-web" })).unwrap();
    let state = |c: &str| k[0]["controls"].as_array().unwrap().iter().find(|x| x["code"] == c).unwrap()["state"].clone();
    assert_eq!([state("CI"), state("SI"), state("DI")], ["fail", "fail", "pass"]);

    let (_, got) = go(&e, all(&site(true)));
    assert_eq!(got.into_iter().collect::<Vec<_>>(), ["web.no-https", "web.password-http"]);
    // Without the permission only the safe part.
    let (id, got) = go(&e, json!({ "name": "s", "kind": "web", "address": site(false), "options": { "active": true } }));
    assert!(!got.contains("web.xss") && got.contains("web.exposed-env"));
    assert!(api::call(&e, "scan", &json!({ "id": id })).unwrap()["scan"]["notes"].to_string().contains("passive-only"));
    e.close();
}

/// The shop to practise on: its faults are found, repaired it is nearly clean, and the two compare.
#[test]
fn the_practice_shop_has_faults_that_can_be_repaired() {
    let (_d, e) = engine();
    let address = api::call(&e, "practice", &json!({})).unwrap()["address"].clone();
    let shop = |fixed: bool| json!({ "name": "s", "kind": "web", "address": address, "authorized": true, "options": { "active": true, "practice": address, "practiceFixed": fixed } });
    let (_, bad) = go(&e, shop(false));
    for r in ["web.xss", "web.sqli-error", "web.traversal", "web.redirect", "web.exposed-env", "web.csp", "web.cookie-httponly", "web.comment-secret", "web.source-map", "web.version-shown", "web.login-unlimited", "web.cache-login", "web.api-docs", "web.api-open"] { assert!(bad.contains(r), "{r} not in {bad:?}") }
    let (_, good) = go(&e, shop(true));
    assert_eq!(good.into_iter().collect::<Vec<_>>(), ["web.no-https", "web.password-http"]);
    // Browsed through the relay by somebody who signs in, the check gets behind the sign-in, too.
    let id = api::call(&e, "saveTarget", &json!({ "target": shop(false) })).unwrap()["id"].clone();
    let url = api::call(&e, "relayStart", &json!({ "id": id })).unwrap()["url"].as_str().unwrap().trim_end_matches('/').to_string();
    let host = url.trim_start_matches("http://").to_string();
    let port = host.rsplit(':').next().unwrap().to_string();
    let visit = |method: &str, path: &str, cookie: &str, body: &str| {
        use std::io::{Read, Write};
        let mut s = std::net::TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        write!(s, "{method} {path} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: Browser\r\nCookie: {cookie}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        let mut t = String::new();
        let _ = s.read_to_string(&mut t);
        t
    };
    assert!(visit("POST", "/login", "a=1", "user=kim&pw=x").contains("shop_session=signed-in"));
    assert!(visit("GET", "/my", "shop_session=signed-in", "").contains("/my/orders?id=7"));
    assert_eq!(api::call(&e, "relayKeep", &json!({})).unwrap(), json!({ "signedIn": true, "pages": 1 }));
    api::call(&e, "relayStop", &json!({})).unwrap();
    let signed = e.store().target(id.as_i64().unwrap()).unwrap();
    let scan = seccore::scan::run_now(&e, signed).unwrap();
    let places: Vec<String> = e.store().findings(scan).unwrap().into_iter().filter(|f| f.rule == "web.sqli-error").map(|f| f.location).collect();
    assert!(places.iter().any(|p| p.contains("/my/orders")), "{places:?}");
    // The two examples of the start page (here, because there is one shop for all tests).
    let mut missed = vec![];
    for id in ["web-shop", "web-shop-repaired"] { example(&e, id, &mut missed) }
    assert!(missed.is_empty(), "{}", missed.join("\n"));
    e.close();
}

/// Opens an example as the start page does and holds it to what it promises.
fn example(e: &Arc<Engine>, id: &str, missed: &mut Vec<String>) {
    let s = seccore::samples::find(id).unwrap();
    let t = api::call(e, "sampleOpen", &json!({ "id": id, "discard": true })).unwrap();
    let scan = api::call(e, "start", &json!({ "id": t["id"] })).unwrap()["scanId"].as_i64().unwrap();
    while e.jobs().contains_key(&scan) { std::thread::sleep(std::time::Duration::from_millis(20)) }
    let v = api::call(e, "scan", &json!({ "id": scan })).unwrap();
    assert_eq!(v["scan"]["state"], "done", "{id}: {}", v["scan"]);
    let got: BTreeSet<&str> = v["findings"].as_array().unwrap().iter().map(|f| f["rule"].as_str().unwrap()).collect();
    let there = |r: &str| got.iter().any(|g| *g == r || r.strip_suffix('*').is_some_and(|p| g.starts_with(p)));
    let wrong: Vec<&String> = s.expect.iter().filter(|r| !there(r)).chain(s.absent.iter().filter(|r| there(r))).collect();
    if !wrong.is_empty() { missed.push(format!("{id}: {wrong:?}, found {got:?}")) }
}
#[test]
fn every_example_finds_what_it_promises() {
    let (_d, e) = engine();
    let mut missed = vec![];
    for s in seccore::samples::all().iter().filter(|s| s.kind != "web") { example(&e, &s.id, &mut missed) }
    assert!(missed.is_empty(), "{}", missed.join("\n"));
    e.close();
}

/// Files are remembered at the first check; what changes afterwards is told until it is accepted.
#[test]
fn changed_files_are_told_until_they_are_accepted() {
    let (_d, e) = engine();
    let d = tempfile::tempdir().unwrap();
    let put = |n: &str, t: &str| std::fs::write(d.path().join(n), t).unwrap();
    put("a.bin", "one"); put("b.log", "one"); put("c.txt", "one");
    let mut t = json!({ "name": "s", "kind": "source", "address": d.path().to_str().unwrap(), "options": { "watch": true, "history": false, "exclude": "*.log" } });
    t["id"] = api::call(&e, "saveTarget", &json!({ "target": t })).unwrap()["id"].clone();
    let files = |l: &BTreeSet<String>| l.iter().filter(|r| r.starts_with("file.")).cloned().collect::<Vec<_>>();
    assert_eq!(api::call(&e, "watchAccept", &json!({ "id": t["id"] })).unwrap_err().code, "no-state");
    let (id, got) = go(&e, t.clone());
    assert!(files(&got).is_empty());
    assert!(api::call(&e, "scan", &json!({ "id": id })).unwrap()["scan"]["notes"].to_string().contains("baseline-made"));
    put("a.bin", "two"); put("b.log", "two"); put("d.txt", "new"); std::fs::remove_file(d.path().join("c.txt")).unwrap();
    for _ in 0..2 { assert_eq!(files(&go(&e, t.clone()).1), ["file.added", "file.changed", "file.removed"]) }
    api::call(&e, "watchAccept", &json!({ "id": t["id"] })).unwrap();
    assert!(files(&go(&e, t.clone()).1).is_empty());
    // The known state is kept in the project file.
    let f = d.path().join("p.msec");
    api::call(&e, "projectSave", &json!({ "file": f.to_str().unwrap() })).unwrap();
    api::call(&e, "projectOpen", &json!({ "file": f.to_str().unwrap(), "discard": true })).unwrap();
    put("a.bin", "three");
    assert_eq!(files(&go(&e, t.clone()).1), ["file.added", "file.changed"]);
    e.close();
}
/// The list of parts of a scan, read back by the checker itself.
#[test]
fn a_list_of_parts_can_be_checked_again() {
    let (_d, e) = engine();
    let t = api::call(&e, "sampleOpen", &json!({ "id": "licences", "discard": true })).unwrap();
    let (id, first) = go(&e, t);
    let made = api::call(&e, "export", &json!({ "scan": id, "format": "cdx", "assets": false })).unwrap();
    assert_eq!(made["ending"], "cdx.json");
    let v: Value = serde_json::from_str(made["text"].as_str().unwrap()).unwrap();
    assert!(v["bomFormat"] == "CycloneDX" && v["components"].as_array().unwrap().len() == 5, "{v}");
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("bom.cdx.json"), made["text"].as_str().unwrap()).unwrap();
    let (_, again) = go(&e, json!({ "name": "s", "kind": "source", "address": d.path().to_str().unwrap(), "options": { "denyLicenses": "AGPL-3.0, GPL-3.0", "denyPackages": "old-crypto" } }));
    assert_eq!(first, again);
    e.close();
}

/// The list of the notice itself (codes, names, importance) against the one the program shows.
#[test]
fn the_korean_guide_is_there_word_for_word() {
    let bare = |t: &str| t.chars().filter(|c| !c.is_whitespace()).collect::<String>();
    // The notice writes U-1, the guide U-01.
    let code = |c: &str| match c.rsplit_once('-') { Some((a, n)) if n.chars().all(|c| c.is_ascii_digit()) => format!("{a}-{}", n.trim_start_matches('0')), _ => c.to_string() };
    let ours: BTreeSet<(String, String, String)> = seccore::standards::all().iter().filter(|s| s.id.starts_with("kisa-")).flat_map(|s| &s.controls).map(|c| (code(&c.code), bare(&c.name[0]), c.grade.to_string())).collect();
    let theirs: BTreeSet<(String, String, String)> = include_str!("official-kr.txt").lines().map(|l| { let p: Vec<&str> = l.split('|').collect(); (code(p[0]), bare(p[1]), p[2].to_string()) }).collect();
    assert_eq!(theirs.len(), 518);
    assert_eq!(theirs.difference(&ours).collect::<Vec<_>>(), Vec::<&(String, String, String)>::new());
    assert_eq!(ours.difference(&theirs).collect::<Vec<_>>(), Vec::<&(String, String, String)>::new());
}
/// Settings of a router kept in a folder are found by what is in the file.
#[test]
fn a_rule_that_is_off_finds_nothing_and_asks_nothing() {
    let (d, e) = engine();
    let src = d.path().join("src");
    std::fs::create_dir(&src).unwrap();
    std::fs::write(src.join("core-switch.txt"), "version 12.4\nhostname sw\nip http server\ninterface Vlan1\n ip address 10.0.0.1 255.0.0.0\nline vty 0 4\n transport input telnet\n").unwrap();
    let t = json!({ "kind": "source", "name": "s", "address": src, "options": { "history": false } });
    let (_, all) = go(&e, t.clone());
    assert!(all.contains("conf.dev-telnet") && all.contains("conf.dev-http"), "{all:?}");
    api::call(&e, "projectEdit", &json!({ "rulesOff": ["conf.dev-telnet"] })).unwrap();
    let (id, less) = go(&e, t);
    assert!(!less.contains("conf.dev-telnet") && less.contains("conf.dev-http"));
    assert!(!e.store().looked(id).unwrap().contains(&"conf.dev-telnet".to_string()));
    assert!(e.store().scan(id).unwrap()["notes"].as_array().unwrap().iter().any(|n| n["code"] == "rules-off"));
    // The careless site is not even sent a script when that test is off.
    let at = site(false);
    api::call(&e, "projectEdit", &json!({ "rulesOff": ["web.xss"] })).unwrap();
    let (_, web) = go(&e, json!({ "kind": "web", "name": "w", "address": at, "authorized": true, "options": { "active": true } }));
    assert!(!web.contains("web.xss") && web.contains("web.sqli-error"), "{web:?}");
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

/// A secret that was committed and deleted again, seen in the history with the user's own git.
#[test]
fn a_deleted_secret_stays_in_the_history() {
    let p = tempfile::tempdir().unwrap();
    let git = |a: &[&str]| std::process::Command::new("git").arg("-C").arg(p.path()).args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]).args(a).output().is_ok_and(|o| o.status.success());
    if !git(&["init", "-q"]) { return }
    let secret = format!("ghp_{}", "a8Fk2LmQ9xZr4TyU7wVb1NcE5dHs3GjK6pXo");
    std::fs::write(p.path().join("a.py"), format!("token = \"{secret}\"\n")).unwrap();
    assert!(git(&["add", "."]) && git(&["commit", "-qm", "a"]));
    std::fs::write(p.path().join("a.py"), "token = load()\n").unwrap();
    assert!(git(&["commit", "-qam", "b"]));
    let (_d, e) = engine();
    let (id, got) = go(&e, json!({ "name": "p", "kind": "source", "address": p.path() }));
    assert!(got.contains("secret.in-history") && !got.contains("secret.github"), "{got:?}");
    assert!(!api::call(&e, "scan", &json!({ "id": id })).unwrap().to_string().contains(&secret));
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

/// The real public services: an old library and an old program must be known there, online and then
/// from a downloaded set. Needs the internet: `cargo test -p seccore --test scans -- --ignored`
#[test]
#[ignore = "asks public services on the internet"]
fn the_public_databases_answer() {
    let (_d, e) = engine();
    let p = tempfile::tempdir().unwrap();
    std::fs::write(p.path().join("Gemfile.lock"), "GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (2.0.1)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  rack\n").unwrap();
    let source = json!({ "name": "p", "kind": "source", "address": p.path() });
    e.change_settings(&json!({ "lookup": "online" })).unwrap();
    assert!(go(&e, source.clone()).1.contains("vuln.package"), "online");
    let n = seccore::vulndb::download(&e, "RubyGems").unwrap();
    assert!(n > 500, "{n} entries");
    e.change_settings(&json!({ "lookup": "offline" })).unwrap();
    assert!(go(&e, source).1.contains("vuln.package"), "offline");
}
