//! The web server: the page's files, signing in, and `POST /api` — one call into the engine.
//!
//! Who may call: a browser with the session cookie (HttpOnly, SameSite=Strict) that also sends the
//! header X-MySecurityChecker, which another site's page cannot add. The password is kept as an Argon2 hash;
//! wrong ones are answered more and more slowly.
use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use seccore::engine::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::net::IpAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tiny_http::{Header, Method, Request, Response, Server};

include!(concat!(env!("OUT_DIR"), "/files.rs"));

const COOKIE: &str = "mysecuritychecker";
const SESSION: Duration = Duration::from_secs(30 * 86_400);
/// The largest request: a call into the engine, as JSON.
const LARGEST: u64 = 120 << 20;
const THREADS: usize = 64;

pub struct Options {
    pub host: String,
    pub port: u16,
    pub exact_port: bool,
    pub data: PathBuf,
    pub source: Option<PathBuf>,
    pub login: bool,
    /// Files may be edited from other computers, too.
    pub edit: bool,
}

pub struct Running {
    pub url: String,
    pub setup_code: Option<String>,
    #[cfg_attr(not(test), allow(dead_code))]
    pub engine: Arc<Engine>,
}

struct Site {
    engine: Arc<Engine>,
    data: PathBuf,
    source: Option<PathBuf>,
    login: bool,
    /// Whether the page may write into the checked folders.
    edit: bool,
    setup_code: Option<String>,
    sessions: Mutex<HashMap<[u8; 32], Instant>>,
    /// Wrong passwords in a row, and when the next try is allowed.
    failures: Mutex<(u32, Instant)>,
    busy: AtomicUsize,
}

fn password_file(data: &Path) -> PathBuf {
    data.join("web.json")
}
fn saved_hash(data: &Path) -> Option<String> {
    let v: Value = serde_json::from_slice(&std::fs::read(password_file(data)).ok()?).ok()?;
    v["password"].as_str().map(String::from)
}
pub fn set_password(data: &Path, password: &str) -> Result<(), String> {
    if password.chars().count() < 8 {
        return Err("short".into());
    }
    let hash = Argon2::default().hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng)).map_err(|e| e.to_string())?.to_string();
    std::fs::create_dir_all(data).map_err(|e| e.to_string())?;
    std::fs::write(password_file(data), json!({ "password": hash }).to_string()).map_err(|e| e.to_string())
}
fn password_ok(data: &Path, password: &str) -> bool {
    saved_hash(data).is_some_and(|h| PasswordHash::new(&h).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok()))
}

pub fn start(o: Options) -> Result<Running, String> {
    let local = o.host == "localhost" || o.host.parse::<IpAddr>().is_ok_and(|a| a.is_loopback());
    if !o.login && !local {
        return Err("--no-login works on 127.0.0.1 only".into());
    }
    let engine = Engine::open(&o.data.join("data"), false, true).map_err(|e| format!("{}: {e}", o.data.display()))?;
    let mut server = Server::http((o.host.as_str(), o.port));
    let mut port = o.port;
    while server.is_err() && !o.exact_port && port < o.port + 50 {
        port += 1;
        server = Server::http((o.host.as_str(), port));
    }
    let server = server.map_err(|e| format!("{}:{}: {e}", o.host, o.port))?;
    let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(port);
    // The first visitor chooses the password: whoever sees this console, not whoever comes first.
    let setup_code = (o.login && saved_hash(&o.data).is_none()).then(|| seccore::util::random_id().chars().take(8).collect::<String>());
    let site = Arc::new(Site { engine: engine.clone(), data: o.data, source: o.source, login: o.login, edit: local || o.edit, setup_code: setup_code.clone(), sessions: Default::default(), failures: Mutex::new((0, Instant::now())), busy: AtomicUsize::new(0) });
    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            if site.busy.fetch_add(1, SeqCst) >= THREADS {
                site.busy.fetch_sub(1, SeqCst);
                let _ = request.respond(Response::from_string("busy").with_status_code(503));
                continue;
            }
            let site = site.clone();
            std::thread::spawn(move || {
                let _ = site.answer(request);
                site.busy.fetch_sub(1, SeqCst);
            });
        }
    });
    let shown = if local || o.host == "0.0.0.0" || o.host == "::" { "127.0.0.1".to_string() } else { o.host };
    Ok(Running { url: format!("http://{shown}:{port}/"), setup_code, engine })
}

fn mime(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("a plain header")
}
fn sent<'a>(r: &'a Request, name: &str) -> &'a str {
    r.headers().iter().find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name)).map(|h| h.value.as_str()).unwrap_or("")
}

fn reply(r: Request, status: u16, kind: &str, body: Vec<u8>, more: Vec<Header>) -> std::io::Result<()> {
    let mut out = Response::from_data(body).with_status_code(status).with_header(header("Content-Type", kind));
    for (k, v) in [
        ("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; font-src 'self' data:; frame-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
        ("X-Content-Type-Options", "nosniff"),
        ("Referrer-Policy", "no-referrer"),
        ("Cache-Control", "no-store"),
        ("Cross-Origin-Opener-Policy", "same-origin"),
    ] {
        out.add_header(header(k, v));
    }
    for h in more {
        out.add_header(h);
    }
    r.respond(out)
}
fn json_reply(r: Request, status: u16, v: Value, more: Vec<Header>) -> std::io::Result<()> {
    reply(r, status, "application/json; charset=utf-8", v.to_string().into_bytes(), more)
}

fn body(r: &mut Request, most: u64) -> Result<Value, &'static str> {
    if r.body_length().unwrap_or(0) as u64 > most {
        return Err("too-big");
    }
    let mut b = Vec::new();
    r.as_reader().take(most + 1).read_to_end(&mut b).map_err(|_| "io")?;
    if b.len() as u64 > most {
        return Err("too-big");
    }
    serde_json::from_slice(&b).map_err(|_| "data")
}

impl Site {
    fn session(&self, r: &Request) -> Option<[u8; 32]> {
        let token = sent(r, "Cookie").split(';').find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('='))?.to_string();
        let key: [u8; 32] = Sha256::digest(token.as_bytes()).into();
        let mut all = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        all.retain(|_, t| t.elapsed() < SESSION);
        let t = all.get_mut(&key)?;
        *t = Instant::now();
        Some(key)
    }

    /// Without a password the address itself must be this computer's: a page elsewhere whose name
    /// was pointed here ("DNS rebinding") sends its own name.
    fn allowed(&self, r: &Request) -> bool {
        if self.login {
            return self.session(r).is_some();
        }
        let host = sent(r, "Host");
        let name = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
        ["127.0.0.1", "localhost", "[::1]"].contains(&name)
    }

    fn file(&self, name: &str) -> Option<Vec<u8>> {
        let Some(root) = &self.source else { return FILES.iter().find(|f| f.0 == name).map(|f| f.1.to_vec()) };
        let rel = Path::new(name);
        if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
            return None;
        }
        let top = name.split('/').next().unwrap_or("");
        let base = if ["index.html", "src", "doc", "assets", "test"].contains(&top) { root.clone() } else { root.join("public") };
        std::fs::read(base.join(rel)).ok()
    }

    fn answer(&self, mut r: Request) -> std::io::Result<()> {
        let path = r.url().split(['?', '#']).next().unwrap_or("/").trim_start_matches('/').to_string();
        let ours = !sent(&r, "X-MySecurityChecker").is_empty();
        match (r.method().clone(), path.as_str()) {
            (Method::Post, "api") => {
                if !ours || !self.allowed(&r) {
                    return json_reply(r, 401, json!({ "error": "sign-in|" }), vec![]);
                }
                let v = match body(&mut r, LARGEST) {
                    Ok(v) => v,
                    Err(e) => return json_reply(r, if e == "too-big" { 413 } else { 400 }, json!({ "error": format!("{e}|") }), vec![]),
                };
                let method = v["method"].as_str().unwrap_or("");
                if method == "codeSave" && !self.edit {
                    return json_reply(r, 200, json!({ "error": "code-remote|--edit-files" }), vec![]);
                }
                let out = seccore::api::call(&self.engine, method, &v["args"]);
                json_reply(r, 200, match out { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "error": e.to_string() }) }, vec![])
            }
            (Method::Post, "login") if ours => self.sign_in(r),
            (Method::Post, "logout") if ours => {
                if let Some(key) = self.session(&r) {
                    self.sessions.lock().unwrap_or_else(|p| p.into_inner()).remove(&key);
                }
                json_reply(r, 200, json!({ "ok": true }), vec![header("Set-Cookie", &format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"))])
            }
            (Method::Post, "password") if ours && self.login && self.session(&r).is_some() => {
                let v = body(&mut r, 8192).unwrap_or_default();
                let old = v["old"].as_str().unwrap_or("");
                if !password_ok(&self.data, old) {
                    return json_reply(r, 403, json!({ "error": "login|" }), vec![]);
                }
                match set_password(&self.data, v["new"].as_str().unwrap_or("")) {
                    Ok(()) => {
                        // Every other browser has to sign in again.
                        let keep = self.session(&r);
                        self.sessions.lock().unwrap_or_else(|p| p.into_inner()).retain(|k, _| Some(*k) == keep);
                        json_reply(r, 200, json!({ "ok": true }), vec![])
                    }
                    Err(e) => json_reply(r, 400, json!({ "error": format!("short-password|{e}") }), vec![]),
                }
            }
            (Method::Get | Method::Head, "login-state") => json_reply(r, 200, json!({ "setup": self.login && saved_hash(&self.data).is_none(), "login": self.login }), vec![]),
            (Method::Get | Method::Head, "buildinfo.js") => {
                let js = format!("window.__MYSECCHECK_BUILD__ = {};\nwindow.__MYSECCHECK_WEB__ = {};\n", json!({ "version": seccore::api::VERSION }), json!({ "login": self.login }));
                reply(r, 200, mime("x.js"), js.into_bytes(), vec![])
            }
            (Method::Get | Method::Head, p) => {
                let name = match p {
                    "" | "index.html" if self.login && self.session(&r).is_none() => "src/web/login.html",
                    "" => "index.html",
                    p => p,
                };
                match self.file(name) {
                    Some(b) => reply(r, 200, mime(name), b, vec![]),
                    None => reply(r, 404, "text/plain", b"not found".to_vec(), vec![]),
                }
            }
            _ => reply(r, 405, "text/plain", b"not allowed".to_vec(), vec![]),
        }
    }

    fn sign_in(&self, mut r: Request) -> std::io::Result<()> {
        let v = body(&mut r, 8192).unwrap_or_default();
        let password = v["password"].as_str().unwrap_or("");
        let wait = self.failures.lock().unwrap_or_else(|p| p.into_inner()).1.saturating_duration_since(Instant::now());
        if !wait.is_zero() {
            return json_reply(r, 429, json!({ "error": "wait|", "seconds": wait.as_secs() + 1 }), vec![]);
        }
        let ok = if saved_hash(&self.data).is_none() {
            // First visit: the code from the console, then the password chosen now.
            let code = v["code"].as_str().unwrap_or("").trim().to_lowercase();
            if self.setup_code.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(&code)) {
                if set_password(&self.data, password).is_err() {
                    return json_reply(r, 400, json!({ "error": "short-password|" }), vec![]);
                }
                true
            } else {
                false
            }
        } else {
            password_ok(&self.data, password)
        };
        let mut f = self.failures.lock().unwrap_or_else(|p| p.into_inner());
        if !ok {
            f.0 += 1;
            f.1 = Instant::now() + if f.0 < 4 { Duration::from_millis(300) } else { Duration::from_secs(1 << (f.0 - 3).min(8)) };
            drop(f);
            return json_reply(r, 403, json!({ "error": "login|" }), vec![]);
        }
        f.0 = 0;
        drop(f);
        let token = format!("{}{}", seccore::util::random_id(), seccore::util::random_id());
        self.sessions.lock().unwrap_or_else(|p| p.into_inner()).insert(Sha256::digest(token.as_bytes()).into(), Instant::now());
        let secure = if sent(&r, "X-Forwarded-Proto") == "https" { "; Secure" } else { "" };
        json_reply(r, 200, json!({ "ok": true }), vec![header("Set-Cookie", &format!("{COOKIE}={token}; Path=/; Max-Age={}; HttpOnly; SameSite=Strict{secure}", SESSION.as_secs()))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent() -> ureq::Agent {
        ureq::Agent::config_builder().http_status_as_error(false).build().into()
    }
    fn post(url: &str, path: &str, v: Value, headers: &[(&str, &str)]) -> (u16, Value, String) {
        let mut q = agent().post(format!("{url}{path}")).header("Content-Type", "application/json");
        for (k, h) in headers {
            q = q.header(*k, *h);
        }
        let mut a = q.send(v.to_string()).unwrap();
        let cookie = a.headers().get("set-cookie").map(|c| c.to_str().unwrap().split(';').next().unwrap().to_string()).unwrap_or_default();
        (a.status().as_u16(), serde_json::from_str(&a.body_mut().read_to_string().unwrap()).unwrap_or_default(), cookie)
    }
    fn options(dir: &Path, login: bool) -> Options {
        Options { host: "127.0.0.1".into(), port: 0, exact_port: true, data: dir.into(), source: None, login, edit: false }
    }

    #[test]
    fn nothing_without_signing_in() {
        let dir = tempfile::tempdir().unwrap();
        let s = start(options(dir.path(), true)).unwrap();
        let me = ("X-MySecurityChecker", "1");
        let ask = json!({ "method": "version", "args": {} });
        assert_eq!(post(&s.url, "api", ask.clone(), &[me]).0, 401);
        // The first password needs the code from the console, and must not be short.
        let code = s.setup_code.clone().unwrap();
        assert_eq!(post(&s.url, "login", json!({ "code": "guess", "password": "long enough" }), &[me]).0, 403);
        std::thread::sleep(Duration::from_millis(350));
        assert_eq!(post(&s.url, "login", json!({ "code": code, "password": "short" }), &[me]).0, 400);
        let (status, _, cookie) = post(&s.url, "login", json!({ "code": code, "password": "long enough" }), &[me]);
        assert_eq!(status, 200);
        let signed = [me, ("Cookie", cookie.as_str())];
        assert_eq!(post(&s.url, "api", ask.clone(), &signed).1["ok"]["version"], seccore::api::VERSION);
        // Another site can make the browser send the cookie, but not the header.
        assert_eq!(post(&s.url, "api", ask.clone(), &signed[1..]).0, 401);
        // The code is used up; now only the password works.
        assert_eq!(post(&s.url, "login", json!({ "code": code, "password": "another one" }), &[me]).0, 403);
        post(&s.url, "logout", json!({}), &signed);
        assert_eq!(post(&s.url, "api", ask, &signed).0, 401);
        s.engine.close();
    }

    #[test]
    fn wrong_passwords_have_to_wait() {
        let dir = tempfile::tempdir().unwrap();
        set_password(dir.path(), "correct horse").unwrap();
        let s = start(options(dir.path(), true)).unwrap();
        let mut seen = 0;
        for _ in 0..8 {
            if post(&s.url, "login", json!({ "password": "wrong" }), &[("X-MySecurityChecker", "1")]).0 == 429 { seen += 1; }
        }
        assert!(seen >= 5, "{seen}");
        s.engine.close();
    }

    #[test]
    fn without_a_password_only_this_computer() {
        let dir = tempfile::tempdir().unwrap();
        assert!(start(Options { host: "0.0.0.0".into(), ..options(dir.path(), false) }).is_err());
        let s = start(options(dir.path(), false)).unwrap();
        let ask = json!({ "method": "version", "args": {} });
        assert_eq!(post(&s.url, "api", ask.clone(), &[("X-MySecurityChecker", "1")]).0, 200);
        assert_eq!(post(&s.url, "api", ask, &[("X-MySecurityChecker", "1"), ("Host", "evil.example")]).0, 401);
        s.engine.close();
    }

    #[test]
    fn files_are_not_changed_from_other_computers() {
        let ask = json!({ "method": "codeSave", "args": {} });
        let me = ("X-MySecurityChecker", "1");
        // "localhost." is this computer, written so that it is not known as such: nothing opens to the network here.
        for (host, edit, refused) in [("localhost.", false, true), ("localhost.", true, false), ("127.0.0.1", false, false)] {
            let dir = tempfile::tempdir().unwrap();
            set_password(dir.path(), "correct horse").unwrap();
            let s = start(Options { host: host.into(), edit, ..options(dir.path(), true) }).unwrap();
            let url = s.url.replace("localhost.", "localhost");
            let (status, _, cookie) = post(&url, "login", json!({ "password": "correct horse" }), &[me]);
            assert_eq!(status, 200);
            let (_, body, _) = post(&url, "api", ask.clone(), &[me, ("Cookie", cookie.as_str())]);
            assert_eq!(body.to_string().contains("code-remote"), refused, "{host} {edit}: {body}");
            s.engine.close();
        }
    }

    #[test]
    fn files_stay_inside_the_site() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("secret.txt"), "x").unwrap();
        std::fs::create_dir_all(dir.path().join("site/src")).unwrap();
        std::fs::write(dir.path().join("site/src/a.js"), "1").unwrap();
        let s = start(Options { source: Some(dir.path().join("site")), ..options(dir.path(), false) }).unwrap();
        let get = |p: &str| agent().get(format!("{}{p}", s.url)).call().unwrap().status().as_u16();
        assert_eq!(get("src/a.js"), 200);
        for bad in ["src/%2e%2e/%2e%2e/secret.txt", "src/..%2f..%2fsecret.txt", "web.json"] {
            assert_eq!(get(bad), 404, "{bad}");
        }
        s.engine.close();
    }
}
