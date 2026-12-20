//! Stand-ins on this computer for the drive services (their sign-in, lists, files, versions) and for an S3
//! storage, and what cloud.rs does with them. The real services are not asked by any test.
use crate::cloud::{self, decode, Drive, CONFLICT};
use crate::{drives, oauth, secrets};
use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;

struct Ask {
    method: String,
    /// Decoded, without the query.
    path: String,
    query: BTreeMap<String, String>,
    head: String,
    body: Vec<u8>,
}
impl Ask {
    fn header(&self, name: &str) -> String {
        self.head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_string())).unwrap_or_default()
    }
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
    fn fields(&self) -> BTreeMap<String, String> {
        fields(&String::from_utf8_lossy(&self.body))
    }
}
fn fields(text: &str) -> BTreeMap<String, String> {
    text.split('&').filter_map(|p| p.split_once('=')).map(|(k, v)| (decode(k), decode(&v.replace('+', " ")))).collect()
}

/// Status, more headers, body.
type Reply = (u16, Vec<(&'static str, String)>, Vec<u8>);
fn said(v: Value) -> Reply {
    (200, Vec::new(), v.to_string().into_bytes())
}
fn status(n: u16) -> Reply {
    (n, Vec::new(), Vec::new())
}

/// A server on a free port of this computer: its address.
fn serve(mut answer: impl FnMut(&str, &Ask) -> Reply + Send + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let own = base.clone();
    std::thread::spawn(move || {
        for mut s in listener.incoming().flatten() {
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") && s.read(&mut byte).unwrap_or(0) == 1 {
                head.push(byte[0]);
            }
            let head = String::from_utf8_lossy(&head).to_string();
            let mut first = head.lines().next().unwrap_or("").split(' ');
            let method = first.next().unwrap_or("").to_string();
            let target = first.next().unwrap_or("").to_string();
            let (path, query) = target.split_once('?').unwrap_or((&target, ""));
            let mut ask = Ask { method, path: decode(path), query: fields(query), head: head.clone(), body: Vec::new() };
            ask.body = vec![0u8; ask.header("content-length").parse().unwrap_or(0)];
            let _ = s.read_exact(&mut ask.body);
            let (status, headers, body) = answer(&own, &ask);
            let more: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
            let length = if headers.iter().any(|h| h.0 == "Content-Length") { String::new() } else { format!("Content-Length: {}\r\n", body.len()) };
            let _ = write!(s, "HTTP/1.1 {status} X\r\n{more}{length}Connection: close\r\n\r\n");
            let _ = s.write_all(&body);
        }
    });
    base
}

/// The sign-in half of a service: codes for a challenge, tokens for a code, new tokens for old ones.
#[derive(Default)]
struct SignIn {
    challenge: String,
    redirect: String,
    /// The access token that is good now, counted.
    n: u32,
    log: Vec<String>,
}
impl SignIn {
    fn token(&self) -> String {
        format!("Bearer access-{}", self.n)
    }
    fn answer(&mut self, a: &Ask) -> Option<Reply> {
        Some(match a.path.as_str() {
            "/authorize" => {
                assert_eq!((a.query["client_id"].as_str(), a.query["response_type"].as_str(), a.query["code_challenge_method"].as_str()), ("my-app", "code", "S256"));
                (self.challenge, self.redirect) = (a.query["code_challenge"].clone(), a.query["redirect_uri"].clone());
                (302, vec![("Location", format!("{}?code=the%2Fcode&state={}", self.redirect, a.query["state"]))], Vec::new())
            }
            "/token" => {
                let f = a.fields();
                assert_eq!(f["client_id"], "my-app");
                self.log.push(f["grant_type"].clone());
                let good = match f["grant_type"].as_str() {
                    "authorization_code" => f["code"] == "the/code" && f["redirect_uri"] == self.redirect && base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(f["code_verifier"].as_bytes())) == self.challenge,
                    _ => f["refresh_token"] == "refresh-1",
                };
                if !good {
                    return Some((400, Vec::new(), br#"{"error":"invalid_grant"}"#.to_vec()));
                }
                self.n += 1;
                said(json!({ "access_token": format!("access-{}", self.n), "refresh_token": "refresh-1", "expires_in": 3600 }))
            }
            "/revoke" => {
                self.log.push(format!("revoke {}{}", a.fields().get("token").cloned().unwrap_or_default(), a.header("authorization")));
                status(200)
            }
            _ => return None,
        })
    }
}

/// The tests' own settings folder: nothing goes to the system's credential store.
fn own_settings() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| std::env::set_var("MYOMNIDOCS_CONFIG_DIR", std::env::temp_dir().join(format!("myomnidocs-drives-{}", std::process::id()))));
}
/// The tests that sign in take turns (the port and the waiting sign-in are one for the program).
static TURN: Mutex<()> = Mutex::new(());

fn drive(kind: &str, base: &str) -> Drive {
    own_settings();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    Drive { id: format!("test-{kind}"), kind: kind.into(), url: base.into(), client: "my-app".into(), port, auth: format!("{base}/authorize"), token: format!("{base}/token"), ..Default::default() }
}
/// The browser: it goes where it is sent.
fn browser(url: &str) -> Result<(), String> {
    let request = ureq::http::Request::builder().method("GET").uri(url);
    std::thread::spawn(move || cloud::send(request, Vec::new()));
    Ok(())
}

type Files = BTreeMap<String, (Vec<u8>, u32)>;
/// What every drive has to do: the same steps for each service.
fn steps(d: &Drive, versions: bool) {
    let names = |path: &str| cloud::list(d, path).unwrap().as_array().unwrap().iter().map(|i| format!("{}{}", i["path"].as_str().unwrap(), if i["dir"] == true { "/" } else { "" })).collect::<Vec<_>>();
    assert_eq!(names("/"), ["/Docs/", "/a 'b' 한.txt", "/c.txt"], "more than one page, folders first");
    let (data, tag) = cloud::read(d, "/a 'b' 한.txt").unwrap();
    assert!(data == b"hello" && !tag.is_empty());
    let next = cloud::write(d, "/a 'b' 한.txt", b"hello again".to_vec(), Some(&tag)).unwrap();
    assert_ne!(next, tag);
    assert_eq!(cloud::read(d, "/a 'b' 한.txt").unwrap(), (b"hello again".to_vec(), next.clone()));
    if versions {
        // Someone else saved in between.
        assert_eq!(cloud::write(d, "/a 'b' 한.txt", b"mine".to_vec(), Some(&tag)).unwrap_err(), CONFLICT);
        assert_eq!(cloud::read(d, "/a 'b' 한.txt").unwrap().0, b"hello again");
    }
    cloud::mkdir(d, "/Docs/New").unwrap();
    cloud::mkdir(d, "/Docs/New").unwrap();
    cloud::write(d, "/Docs/New/x.odocx", vec![1, 2, 3], None).unwrap();
    assert_eq!(names("/Docs/New"), ["/Docs/New/x.odocx"]);
    assert_eq!(names("/Docs"), ["/Docs/New/"]);
    assert!(cloud::read(d, "/none.txt").unwrap_err().contains("404"));
}

fn signed(kind: &str, answer: impl FnMut(&str, &Ask) -> Reply + Send + 'static, state: &Arc<Mutex<SignIn>>) {
    let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
    let d = drive(kind, &serve(answer));
    assert!(cloud::list(&d, "/").is_err(), "not signed in yet");
    oauth::sign_in(&d, Duration::from_secs(20), browser).unwrap();
    assert!(oauth::signed_in(&d.id));
    steps(&d, true);
    // The service does not take the token any more: a new one, without the user.
    state.lock().unwrap().n += 1;
    cloud::read(&d, "/c.txt").unwrap();
    assert_eq!(state.lock().unwrap().log, ["authorization_code", "refresh_token"]);
    // A large file goes in pieces (where the service wants it).
    let big: Vec<u8> = (0..11 * 1024 * 1024u32).map(|i| i as u8).collect();
    drives::write_in(&d, "/Docs/big.bin", &big, "", 1000).unwrap();
    assert!(cloud::read(&d, "/Docs/big.bin").unwrap().0 == big);
    oauth::sign_out(&d);
    assert!(!oauth::signed_in(&d.id) && cloud::list(&d, "/").is_err());
    let revoked = state.lock().unwrap().log.iter().any(|l| l.starts_with("revoke ") && l.len() > 12);
    assert_eq!(revoked, kind != "graph", "given back where the service takes it");
}

fn start() -> Files {
    [("/Docs/", "", 0), ("/a 'b' 한.txt", "hello", 1), ("/c.txt", "c", 1)].iter().map(|(n, t, v)| (n.to_string(), (t.as_bytes().to_vec(), *v))).collect()
}
/// The names right in a folder ("/Docs/"), folders with a slash at their end.
fn inside(files: &Files, folder: &str) -> Vec<String> {
    files.keys().filter(|k| k.starts_with(folder) && *k != folder && !k[folder.len()..].trim_end_matches('/').contains('/')).cloned().collect()
}
fn put(files: &mut Files, path: &str, data: &[u8]) -> u32 {
    let n = files.get(path).map_or(1, |f| f.1 + 1);
    files.insert(path.into(), (data.to_vec(), n));
    n
}

#[test]
fn the_drive_behind_graph() {
    let state = Arc::new(Mutex::new(SignIn::default()));
    let (mine, mut files) = (state.clone(), start());
    let mut large = (String::new(), Vec::new());
    signed("graph", move |base, a| {
        let mut sign = mine.lock().unwrap();
        if let Some(r) = sign.answer(a) {
            return r;
        }
        // Where the bytes are: without the token.
        if let Some(p) = a.path.strip_prefix("/bytes") {
            assert_eq!(a.header("authorization"), "");
            return (200, Vec::new(), files[p].0.clone());
        }
        if a.path == "/large" {
            assert_eq!(a.header("authorization"), "");
            let range = a.header("content-range");
            assert!(range.starts_with(&format!("bytes {}-", large.1.len())), "{range}");
            large.1.extend(&a.body);
            if !range.ends_with(&format!("/{}", large.1.len())) {
                return (202, Vec::new(), b"{}".to_vec());
            }
            let v = put(&mut files, &large.0.clone(), &std::mem::take(&mut large.1));
            return said(json!({ "eTag": format!("\"{v}\"") }));
        }
        if a.header("authorization") != sign.token() {
            return status(401);
        }
        let rest = a.path.strip_prefix("/me/drive/root").unwrap();
        let (path, what) = match rest.strip_prefix(':') {
            Some(r) => r.rsplit_once(':').map(|(p, w)| (p.to_string(), w.trim_start_matches('/').to_string())).unwrap(),
            None => (String::new(), rest.trim_start_matches('/').to_string()),
        };
        let wrong = || a.header("if-match") != "" && files.get(&path).map(|f| format!("\"{}\"", f.1)) != Some(a.header("if-match"));
        match (a.method.as_str(), what.as_str()) {
            ("GET", "children") => {
                let all = inside(&files, &format!("{path}/"));
                // Two a page.
                let from: usize = a.query.get("skip").map_or(0, |s| s.parse().unwrap());
                let items: Vec<Value> = all.iter().skip(from).take(2).map(|n| { let (d, v) = &files[n]; let name = n.trim_end_matches('/').rsplit('/').next().unwrap(); if n.ends_with('/') { json!({ "name": name, "folder": {}, "eTag": "f" }) } else { json!({ "name": name, "size": d.len(), "eTag": format!("\"{v}\"") }) } }).collect();
                let mut v = json!({ "value": items });
                if from + 2 < all.len() {
                    v["@odata.nextLink"] = json!(format!("{base}/me/drive/root{}children?skip={}", if path.is_empty() { "/".into() } else { format!(":{path}:/") }, from + 2));
                }
                said(v)
            }
            ("GET", "") => files.get(&path).map_or(status(404), |f| said(json!({ "eTag": format!("\"{}\"", f.1) }))),
            ("GET", "content") => if files.contains_key(&path) { (302, vec![("Location", format!("{base}/bytes{}", path.split('/').map(oauth::encode).collect::<Vec<_>>().join("/")))], Vec::new()) } else { status(404) },
            ("PUT", "content") => if wrong() { status(412) } else { said(json!({ "eTag": format!("\"{}\"", put(&mut files, &path, &a.body)) })) },
            ("POST", "createUploadSession") => {
                if wrong() {
                    return status(412);
                }
                large.0 = path;
                said(json!({ "uploadUrl": format!("{base}/large") }))
            }
            ("POST", "children") => {
                let n = format!("{path}/{}/", a.json()["name"].as_str().unwrap());
                if files.contains_key(&n) {
                    return status(409);
                }
                put(&mut files, &n, &[]);
                (201, Vec::new(), b"{}".to_vec())
            }
            x => panic!("{x:?}"),
        }
    }, &state);
}

#[test]
fn the_drive_behind_googleapis() {
    const FOLDER: &str = "application/vnd.google-apps.folder";
    const DOCUMENT: &str = "application/vnd.google-apps.document";
    /// id → parent, name, kind, bytes, version
    type Items = BTreeMap<String, (String, String, String, Vec<u8>, u32)>;
    let state = Arc::new(Mutex::new(SignIn::default()));
    let mine = state.clone();
    let mut items: Items = [("i1", "root", "Docs", FOLDER, ""), ("i2", "root", "a 'b' 한.txt", "text/plain", "hello"), ("i3", "root", "c.txt", "text/plain", "c")].iter().map(|(i, p, n, k, d)| (i.to_string(), (p.to_string(), n.to_string(), k.to_string(), d.as_bytes().to_vec(), 1))).collect();
    let mut waiting: Option<(String, Value)> = None;
    let about = |id: &str, i: &(String, String, String, Vec<u8>, u32)| json!({ "id": id, "name": i.1, "mimeType": i.2, "size": i.3.len().to_string(), "headRevisionId": format!("r{}", i.4) });
    let answer = move |base: &str, a: &Ask| {
        let mut sign = mine.lock().unwrap();
        if let Some(r) = sign.answer(a) {
            return r;
        }
        if a.header("authorization") != sign.token() {
            return status(401);
        }
        match (a.method.as_str(), a.path.as_str()) {
            ("GET", "/drive/v3/files") => {
                // "'root' in parents and name='…' and mimeType='…' and trashed=false"
                let q = a.query["q"].replace("\\'", "\u{1}");
                let part = |key: &str| q.split(" and ").find_map(|p| p.strip_prefix(key)).map(|v| v.trim_matches('\'').replace('\u{1}', "'"));
                let parent = q.split('\'').nth(1).unwrap().to_string();
                let found: Vec<_> = items.iter().filter(|(_, i)| i.0 == parent && part("name=").is_none_or(|n| n == i.1) && part("mimeType=").is_none_or(|k| k == i.2) && part("mimeType!=").is_none_or(|k| k != i.2)).collect();
                let from: usize = a.query.get("pageToken").map_or(0, |s| s.parse().unwrap());
                let mut v = json!({ "files": found.iter().skip(from).take(2).map(|(id, i)| about(id, i)).collect::<Vec<_>>() });
                if from + 2 < found.len() {
                    v["nextPageToken"] = json!((from + 2).to_string());
                }
                said(v)
            }
            ("POST", "/drive/v3/files") => {
                let b = a.json();
                let id = format!("i{}", items.len() + 1);
                items.insert(id, (b["parents"][0].as_str().unwrap().into(), b["name"].as_str().unwrap().into(), b["mimeType"].as_str().unwrap().into(), Vec::new(), 1));
                said(json!({}))
            }
            ("PUT", "/send") => {
                let (id, b) = waiting.take().unwrap();
                let i = items.entry(id.clone()).or_insert_with(|| (b["parents"][0].as_str().unwrap().into(), b["name"].as_str().unwrap().into(), "application/octet-stream".into(), Vec::new(), 0));
                i.3 = a.body.clone();
                i.4 += 1;
                said(about(&id, i))
            }
            (m @ ("POST" | "PATCH"), p) if p.starts_with("/upload/drive/v3/files") => {
                assert_eq!(a.query["uploadType"], "resumable");
                let id = if m == "POST" { format!("i{}", items.len() + 1) } else { p.rsplit('/').next().unwrap().to_string() };
                waiting = Some((id, a.json()));
                (200, vec![("Location", format!("{base}/send"))], Vec::new())
            }
            ("GET", p) => {
                let p = p.strip_prefix("/drive/v3/files/").unwrap();
                if let Some(id) = p.strip_suffix("/export") {
                    assert!(a.query["mimeType"].ends_with("wordprocessingml.document") && items[id].2 == DOCUMENT);
                    return (200, Vec::new(), b"exported".to_vec());
                }
                assert_eq!(a.query["alt"], "media");
                (200, Vec::new(), items[p].3.clone())
            }
            x => panic!("{x:?}"),
        }
    };
    signed("googleapis", answer, &state);

    // A document of the service's own editor: shown and read as a file, never written over.
    let own = serve(|_, a| {
        if a.path == "/token" {
            return said(json!({ "access_token": "t" }));
        }
        if a.path.ends_with("/export") {
            return (200, Vec::new(), b"exported".to_vec());
        }
        let q = &a.query["q"];
        let there = !q.contains("name=") || q.contains("name='Plan'") && !q.contains("mimeType='");
        said(json!({ "files": if there { json!([{ "id": "d", "name": "Plan", "mimeType": DOCUMENT }]) } else { json!([]) } }))
    });
    let d = Drive { id: "test-own".into(), ..drive("googleapis", &own) };
    secrets::set("cloudtoken/test-own", "refresh-1").unwrap();
    assert_eq!(cloud::list(&d, "/").unwrap()[0]["name"], "Plan.docx");
    assert_eq!(cloud::read(&d, "/Plan.docx").unwrap(), (b"exported".to_vec(), String::new()));
}

#[test]
fn the_drive_behind_dropboxapi() {
    let state = Arc::new(Mutex::new(SignIn::default()));
    let (mine, mut files) = (state.clone(), start());
    let mut large: Vec<u8> = Vec::new();
    let answer = move |_: &str, a: &Ask| {
        let mut sign = mine.lock().unwrap();
        if let Some(r) = sign.answer(a) {
            return r;
        }
        if a.header("authorization") != sign.token() {
            return status(401);
        }
        assert_eq!(a.method, "POST");
        let no = |why: &str| (409, Vec::new(), json!({ "error_summary": why }).to_string().into_bytes());
        let head = a.header("dropbox-api-arg");
        assert!(head.is_ascii());
        let arg: Value = if head.is_empty() { a.json() } else { serde_json::from_str(&head).unwrap() };
        let mut save = |arg: &Value, data: &[u8]| {
            let path = arg["path"].as_str().unwrap();
            if arg["mode"][".tag"] == "update" && files.get(path).map(|f| format!("rev{}", f.1)).as_deref() != arg["mode"]["update"].as_str() {
                return no("path/conflict/file/");
            }
            said(json!({ "rev": format!("rev{}", put(&mut files, path, data)) }))
        };
        match a.path.strip_prefix("/2/files/").unwrap() {
            what @ ("list_folder" | "list_folder/continue") => {
                let (folder, from) = if what == "list_folder" { (format!("{}/", arg["path"].as_str().unwrap()), 0) } else { let c = arg["cursor"].as_str().unwrap().split_once('|').unwrap(); (c.0.to_string(), c.1.parse::<usize>().unwrap()) };
                let all = inside(&files, &folder);
                let entries: Vec<Value> = all.iter().skip(from).take(2).map(|n| { let name = n.trim_end_matches('/').rsplit('/').next().unwrap(); if n.ends_with('/') { json!({ ".tag": "folder", "name": name }) } else { json!({ ".tag": "file", "name": name, "size": files[n].0.len(), "rev": format!("rev{}", files[n].1) }) } }).collect();
                said(json!({ "entries": entries, "has_more": from + 2 < all.len(), "cursor": format!("{folder}|{}", from + 2) }))
            }
            "download" => match files.get(arg["path"].as_str().unwrap()) {
                Some(f) => (200, vec![("Dropbox-API-Result", json!({ "rev": format!("rev{}", f.1) }).to_string())], f.0.clone()),
                None => no("path/not_found/"),
            },
            "upload" => save(&arg, &a.body),
            "upload_session/start" => said(json!({ "session_id": "s" })),
            "upload_session/append_v2" => {
                assert_eq!(arg["cursor"]["offset"], large.len());
                large.extend(&a.body);
                said(Value::Null)
            }
            "upload_session/finish" => {
                assert_eq!(arg["cursor"]["offset"], large.len());
                save(&arg["commit"], &std::mem::take(&mut large))
            }
            "create_folder_v2" => {
                let n = format!("{}/", arg["path"].as_str().unwrap());
                if files.contains_key(&n) {
                    return no("path/conflict/folder/");
                }
                put(&mut files, &n, &[]);
                said(json!({}))
            }
            x => panic!("{x}"),
        }
    };
    signed("dropboxapi", answer, &state);
}

#[test]
fn a_sign_in_ends_with_the_right_answer_only() {
    let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
    let state = Arc::new(Mutex::new(SignIn::default()));
    let mine = state.clone();
    let base = serve(move |_, a| mine.lock().unwrap().answer(a).unwrap_or(status(404)));
    let d = Drive { id: "test-answer".into(), ..drive("graph", &base) };
    let get = |url: String| cloud::send(ureq::http::Request::builder().method("GET").uri(url), Vec::new()).map(|r| r.status);
    let port = d.port;
    // Another page's answer (a wrong state) is not taken; the user's refusal is.
    let r = oauth::sign_in(&d, Duration::from_secs(20), |url| {
        let state = fields(url.split_once('?').unwrap().1)["state"].clone();
        std::thread::spawn(move || {
            assert_eq!(get(format!("http://127.0.0.1:{port}/?code=evil&state=other")).unwrap(), 404);
            assert_eq!(get(format!("http://127.0.0.1:{port}/favicon.ico")).unwrap(), 404);
            assert_eq!(get(format!("http://127.0.0.1:{port}/?error=access_denied&state={state}")).unwrap(), 200);
        });
        Ok(())
    });
    assert!(r.unwrap_err().contains("access_denied") && !oauth::signed_in(&d.id));
    // Cancel ends it; so does the time.
    let r = oauth::sign_in(&d, Duration::from_secs(20), |_| {
        oauth::cancel();
        Ok(())
    });
    assert!(r.is_err());
    assert!(oauth::sign_in(&d, Duration::from_millis(80), |_| Ok(())).is_err());
    assert!(oauth::sign_in(&Drive { client: String::new(), ..d }, Duration::from_millis(80), |_| panic!("no id")).is_err());
}

#[test]
fn a_storage_with_the_s3_interface() {
    let mut files: Files = start();
    let conditional = Arc::new(Mutex::new(true));
    let can = conditional.clone();
    let base = serve(move |_, a| {
        let auth = a.header("authorization");
        // (The signature itself is checked with the published example, s3.rs.)
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=KEY/") && auth.contains("/eu-test-1/s3/aws4_request, SignedHeaders=host;") && auth.contains("x-amz-date"), "{auth}");
        assert_eq!(a.header("x-amz-content-sha256"), Sha256::digest(&a.body).iter().map(|b| format!("{b:02x}")).collect::<String>());
        let key = a.path.strip_prefix("/my-bucket").unwrap().to_string();
        let tag = |f: &(Vec<u8>, u32)| format!("\"v{}\"", f.1);
        match a.method.as_str() {
            "GET" if a.query.contains_key("list-type") => {
                let folder = format!("/{}", a.query["prefix"]);
                let mut all = inside(&files, &folder);
                if files.contains_key(&folder) {
                    all.push(folder);
                }
                let from: usize = a.query.get("continuation-token").map_or(0, |s| s.parse().unwrap());
                let text = |t: &str| t.trim_start_matches('/').replace('&', "&amp;").replace('\'', "&apos;");
                let mut xml = String::from("<?xml version=\"1.0\"?><ListBucketResult>");
                for n in all.iter().skip(from).take(2) {
                    xml += &if n.ends_with('/') && *n != format!("/{}", a.query["prefix"]) { format!("<CommonPrefixes><Prefix>{}</Prefix></CommonPrefixes>", text(n)) } else { format!("<Contents><Key>{}</Key><ETag>&quot;v{}&quot;</ETag><Size>{}</Size></Contents>", text(n), files[n].1, files[n].0.len()) };
                }
                if from + 2 < all.len() {
                    xml += &format!("<NextContinuationToken>{}</NextContinuationToken>", from + 2);
                }
                (200, Vec::new(), (xml + "</ListBucketResult>").into_bytes())
            }
            "GET" | "HEAD" => match files.get(&key) {
                Some(f) if a.method == "HEAD" => (200, vec![("ETag", tag(f)), ("Content-Length", f.0.len().to_string())], Vec::new()),
                Some(f) => (200, vec![("ETag", tag(f))], f.0.clone()),
                None => status(404),
            },
            "PUT" => {
                let want = a.header("if-match");
                if !want.is_empty() && !*can.lock().unwrap() {
                    return status(501);
                }
                if !want.is_empty() && files.get(&key).map(tag) != Some(want) {
                    return status(412);
                }
                let n = put(&mut files, &key, &a.body);
                (200, vec![("ETag", format!("\"v{n}\""))], Vec::new())
            }
            x => panic!("{x}"),
        }
    });
    let d = Drive { id: "test-s3".into(), kind: "s3".into(), url: base, user: "KEY".into(), password: Some("SECRET".into()), bucket: "my-bucket".into(), region: "eu-test-1".into(), ..Default::default() };
    steps(&d, true);
    // A server that cannot compare versions itself: the version is looked at before.
    *conditional.lock().unwrap() = false;
    let tag = cloud::read(&d, "/c.txt").unwrap().1;
    let next = cloud::write(&d, "/c.txt", b"new".to_vec(), Some(&tag)).unwrap();
    assert_eq!(cloud::write(&d, "/c.txt", b"old".to_vec(), Some(&tag)).unwrap_err(), CONFLICT);
    assert_eq!(cloud::read(&d, "/c.txt").unwrap(), (b"new".to_vec(), next));
}
