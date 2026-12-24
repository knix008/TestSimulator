//! Browsing the user's own site through this program: every request and answer is seen, can be changed
//! and sent once more, and the sign-in serves the next check.
//!
//! It is no proxy for the whole browser: it stands for one web target the user vouched for, and passes
//! requests on to that site alone. It answers this computer only, under a name nobody can guess
//! (`<random>.localhost`), which also keeps the site's cookies apart from those of other local pages.
//! No certificate is installed. What passes stays in memory and is gone when it is closed.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::http::{send, tester};
use crate::project;
use crate::scan::web::Url;
use crate::util::{now, random_id};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{BTreeSet, VecDeque};
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;
use tiny_http::{Header, Request, Response, Server};

/// Exchanges kept; the oldest go first.
const KEPT: usize = 1000;
/// The most of one body that is kept to look at, and that is passed on.
const SHOWN: usize = 512 << 10;
const LARGEST: u64 = 64 << 20;
const THREADS: usize = 24;

type Heads = Vec<(String, String)>;
pub struct Exchange { id: u64, at: i64, method: String, path: String, asked: Heads, body: Vec<u8>, status: u16, heads: Heads, answer: Vec<u8>, size: usize, ms: u64, again: bool, error: String }

pub struct Relay {
    pub url: String,
    host: String,
    pub target: i64,
    /// The site, without a "/" at the end.
    site: String,
    server: Arc<Server>,
    agent: ureq::Agent,
    list: Mutex<(u64, VecDeque<Exchange>)>,
    closed: AtomicBool,
    busy: AtomicUsize,
}

fn header<'a>(h: &'a Heads, name: &str) -> Option<&'a str> {
    h.iter().find(|x| x.0.eq_ignore_ascii_case(name)).map(|x| x.1.as_str())
}
fn kind(h: &Heads) -> String {
    header(h, "content-type").unwrap_or("").split(';').next().unwrap_or("").trim().to_lowercase()
}
fn is_text(kind: &str) -> bool {
    kind.starts_with("text/") || ["json", "javascript", "xml", "x-www-form-urlencoded", "graphql"].iter().any(|k| kind.contains(k)) && !kind.contains("officedocument")
}
/// Replaces an address in bytes of any encoding, but not the beginning of a longer name.
fn replace(b: &[u8], from: &str, to: &str) -> Vec<u8> {
    let f = from.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() {
        let end = i + f.len();
        let same = b[i].eq_ignore_ascii_case(&f[0]) && b.get(i..end).is_some_and(|x| x.eq_ignore_ascii_case(f)) && match b.get(end) {
            Some(c) if c.is_ascii_alphanumeric() || matches!(c, b'-' | b':' | b'_') => false,
            Some(b'.') => !b.get(end + 1).is_some_and(|c| c.is_ascii_alphanumeric()),
            _ => true,
        };
        if same { out.extend(to.as_bytes()); i = end } else { out.push(b[i]); i += 1 }
    }
    out
}
fn swap(text: &str, from: &str, to: &str) -> String {
    String::from_utf8_lossy(&replace(text.as_bytes(), from, to)).into_owned()
}
/// A cookie as this address can keep it: for this host, also without encryption.
fn cookie(c: &str) -> String {
    let marked = c.starts_with("__Host-") || c.starts_with("__Secure-");
    c.split(';').enumerate().filter(|(n, p)| {
        let p = p.trim().to_lowercase();
        *n == 0 || !(p.starts_with("domain") || p == "partitioned" || (p == "secure" || p.replace(' ', "") == "samesite=none") && !marked)
    }).map(|p| p.1).collect::<Vec<_>>().join(";")
}

impl Relay {
    fn here(&self) -> &str {
        self.url.trim_end_matches('/')
    }
    /// The request as the site is to get it.
    fn outward(&self, h: Heads) -> Heads {
        const OWN: &[&str] = &["host", "connection", "keep-alive", "proxy-connection", "proxy-authorization", "te", "trailer", "upgrade", "expect", "accept-encoding", "content-length", "transfer-encoding"];
        h.into_iter().filter(|(k, _)| !OWN.contains(&k.to_lowercase().as_str())).map(|(k, v)| { let v = swap(&v, self.here(), &self.site); (k, v) }).collect()
    }
    /// The answer as the browser is to get it: its addresses lead through here.
    fn inward(&self, h: &Heads, body: Vec<u8>) -> (Heads, Vec<u8>) {
        const OWN: &[&str] = &["connection", "keep-alive", "content-length", "transfer-encoding", "content-encoding", "strict-transport-security", "alt-svc", "public-key-pins", "clear-site-data"];
        let heads = h.iter().filter(|(k, _)| !OWN.contains(&k.as_str())).map(|(k, v)| {
            let v = match k.as_str() {
                "set-cookie" => cookie(v),
                k if k.starts_with("content-security-policy") => swap(v, &self.site, self.here()).split(';').filter(|d| !matches!(d.trim(), "upgrade-insecure-requests" | "block-all-mixed-content")).collect::<Vec<_>>().join(";"),
                _ => swap(v, &self.site, self.here()),
            };
            (k.clone(), v)
        }).collect();
        if !is_text(&kind(h)) { return (heads, body) }
        let body = replace(&body, &self.site, self.here());
        (heads, replace(&body, &self.site.replace('/', "\\/"), &self.here().replace('/', "\\/")))
    }
    /// Sends one request to the site, and keeps it.
    fn pass(&self, method: &str, path: &str, asked: Heads, body: Vec<u8>, again: bool) -> (u64, u16, Heads, Vec<u8>, String) {
        let start = Instant::now();
        let heads: Vec<(&str, &str)> = asked.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        let to: String = format!("{}{path}", self.site).chars().map(|c| if c.is_ascii_graphic() && !"\"<>\\^`{|}".contains(c) { c.to_string() } else { crate::vulndb::encode(&c.to_string()) }).collect();
        let (status, got, answer, error) = match send(&self.agent, method, &to, &heads, &body, LARGEST) {
            Ok(r) => (r.status, r.headers, r.body, String::new()),
            Err(e) => (502, vec![], vec![], e.to_string()),
        };
        let mut l = self.list.lock().unwrap_or_else(|p| p.into_inner());
        l.0 += 1;
        let id = l.0;
        l.1.push_back(Exchange { id, at: now(), method: method.into(), path: path.into(), asked, body: body[..body.len().min(SHOWN)].to_vec(), status, heads: got.clone(), answer: answer[..answer.len().min(SHOWN)].to_vec(), size: answer.len(), ms: start.elapsed().as_millis() as u64, again, error: error.clone() });
        if l.1.len() > KEPT { l.1.pop_front(); }
        (id, status, got, answer, error)
    }
    fn answer(&self, mut r: Request) {
        let plain = |status: u16, text: &str| Response::from_string(text).with_status_code(status);
        let asked: Heads = r.headers().iter().map(|h| (h.field.to_string(), h.value.to_string())).collect();
        // Only under its own name: another site's page can neither guess it nor point a name of its own here.
        if !header(&asked, "host").is_some_and(|h| h.eq_ignore_ascii_case(&self.host)) { let _ = r.respond(plain(403, "")); return }
        let (method, path) = (r.method().to_string(), r.url().to_string());
        if !path.starts_with('/') || method == "CONNECT" || header(&asked, "upgrade").is_some() { let _ = r.respond(plain(501, "MySecurityChecker: not passed on")); return }
        let mut body = vec![];
        if r.as_reader().take(LARGEST + 1).read_to_end(&mut body).is_err() || body.len() as u64 > LARGEST { let _ = r.respond(plain(413, "MySecurityChecker: too large")); return }
        let asked = self.outward(asked);
        let form = is_text(&kind(&asked));
        let body = if form { replace(&body, self.here(), &self.site) } else { body };
        let (_, status, heads, answer, error) = self.pass(&method, &path, asked, body, false);
        if !error.is_empty() { let _ = r.respond(plain(502, &format!("MySecurityChecker\n\n{error}"))); return }
        let (heads, answer) = self.inward(&heads, answer);
        let mut a = Response::from_data(answer).with_status_code(status);
        for (k, v) in heads { if let Ok(h) = Header::from_bytes(k, v) { a.add_header(h) } }
        let _ = r.respond(a);
    }
    fn close(&self) {
        self.closed.store(true, SeqCst);
        for _ in 0..2 { self.server.unblock() }
    }
}
impl Drop for Relay {
    fn drop(&mut self) {
        self.close();
    }
}

fn the(e: &Engine) -> Result<Arc<Relay>> {
    e.relay.lock().unwrap_or_else(|p| p.into_inner()).clone().ok_or_else(|| Error::new("relay-off", ""))
}
pub fn stop(e: &Engine) {
    if let Some(r) = e.relay.lock().unwrap_or_else(|p| p.into_inner()).take() { r.close() }
}

/// Opens the way to a target's site; one at a time.
pub fn start(e: &Engine, target: i64) -> Result<Value> {
    let mut t = e.store().target(target)?;
    if t.kind != "web" { return err("data", &t.kind) }
    // The user's word is needed here even for a site on this network.
    if !t.authorized { return err("not-authorized", &t.address) }
    if t.text("practice") == t.address && !t.address.is_empty() { t.address = crate::practice::start(t.flag("practiceFixed", false), e.settings()["language"] != "en")? }
    let mut to = Url::parse(&t.address).ok_or_else(|| Error::new("address", &t.address))?;
    let agent = tester(60);
    // http → https and a.com → www.a.com, as a check does it.
    let bare = |h: &str| h.trim_start_matches("www.").to_string();
    for _ in 0..5 {
        let p = send(&agent, "GET", &to.text(), &[], &[], LARGEST)?;
        match header(&p.headers, "location").filter(|_| (300..400).contains(&p.status)).and_then(|l| to.join(l)) {
            Some(n) if bare(&n.host) == bare(&to.host) && !n.same_site(&to) => to = n,
            _ => break,
        }
    }
    stop(e);
    let server = Arc::new(Server::http(("127.0.0.1", 0)).map_err(|x| Error::new("connect", x))?);
    let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);
    let host = format!("check-{}.localhost:{port}", &random_id()[..16]);
    let r = Arc::new(Relay { url: format!("http://{host}/"), host, target, site: to.origin(), server, agent, list: Mutex::default(), closed: AtomicBool::new(false), busy: AtomicUsize::new(0) });
    let (weak, server) = (Arc::downgrade(&r), r.server.clone());
    std::thread::spawn(move || loop {
        let got = server.recv();
        let Some(r) = weak.upgrade().filter(|r| !r.closed.load(SeqCst)) else { return };
        let Ok(q) = got else { continue };
        if r.busy.fetch_add(1, SeqCst) >= THREADS { r.busy.fetch_sub(1, SeqCst); r.answer(q); continue }
        std::thread::spawn(move || { r.answer(q); r.busy.fetch_sub(1, SeqCst); });
    });
    *e.relay.lock().unwrap_or_else(|p| p.into_inner()) = Some(r);
    state(e, 0)
}

fn row(x: &Exchange) -> Value {
    json!({ "id": x.id, "at": x.at, "method": x.method, "path": x.path, "status": x.status, "kind": kind(&x.heads), "size": x.size, "ms": x.ms, "again": x.again, "error": x.error })
}
/// Whether it is open, and the exchanges after number `since`.
pub fn state(e: &Engine, since: u64) -> Result<Value> {
    let Ok(r) = the(e) else { return Ok(json!({ "on": false })) };
    let l = r.list.lock().unwrap_or_else(|p| p.into_inner());
    let sign = l.1.iter().any(|x| !x.again && (header(&x.asked, "cookie").is_some() || header(&x.asked, "authorization").is_some()));
    Ok(json!({ "on": true, "url": r.url, "site": r.site, "targetId": r.target, "first": l.1.front().map_or(0, |x| x.id), "last": l.0, "signedIn": sign, "list": l.1.iter().filter(|x| x.id > since).map(row).collect::<Vec<_>>() }))
}
fn lines(h: &Heads) -> String {
    h.iter().map(|(k, v)| format!("{k}: {v}")).collect::<Vec<_>>().join("\n")
}
/// One exchange with everything in it.
pub fn get(e: &Engine, id: u64) -> Result<Value> {
    let r = the(e)?;
    let l = r.list.lock().unwrap_or_else(|p| p.into_inner());
    let x = l.1.iter().find(|x| x.id == id).ok_or_else(|| Error::new("not-found", id))?;
    let text = |h: &Heads, b: &[u8]| if b.is_empty() { json!("") } else if is_text(&kind(h)) || !b.contains(&0) && std::str::from_utf8(b).is_ok() { json!(String::from_utf8_lossy(b)) } else { Value::Null };
    let mut v = row(x);
    v["asked"] = json!(lines(&x.asked));
    v["body"] = text(&x.asked, &x.body);
    v["heads"] = json!(lines(&x.heads));
    v["answer"] = text(&x.heads, &x.answer);
    v["cut"] = json!(x.size > SHOWN);
    Ok(v)
}
/// Sends one request as the user wrote it, to the same site; its number.
pub fn again(e: &Engine, a: &Value) -> Result<u64> {
    let r = the(e)?;
    let (method, path) = (a["method"].as_str().unwrap_or("GET").trim().to_uppercase(), a["path"].as_str().unwrap_or("/").trim());
    if method.is_empty() || method.len() > 20 || !method.chars().all(|c| c.is_ascii_uppercase() || c == '-') || method == "CONNECT" { return err("data", method) }
    if !path.starts_with('/') || path.contains(char::is_whitespace) { return err("relay-path", path) }
    let mut heads: Heads = vec![];
    for l in a["headers"].as_str().unwrap_or("").lines().filter(|l| !l.trim().is_empty()) {
        let (k, v) = l.split_once(':').ok_or_else(|| Error::new("relay-header", l))?;
        if k.trim().is_empty() || !k.trim().chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) { return err("relay-header", l) }
        heads.push((k.trim().into(), v.trim().into()));
    }
    let (id, _, _, _, error) = r.pass(&method, path, r.outward(heads), a["body"].as_str().unwrap_or("").as_bytes().to_vec(), true);
    if error.is_empty() { Ok(id) } else { let (code, detail) = error.split_once('|').unwrap_or(("connect", &error)); err(match code { "timeout" => "timeout", "dns" => "dns", "address" => "address", _ => "connect" }, detail) }
}
pub fn clear(e: &Engine) -> Result<()> {
    the(e)?.list.lock().unwrap_or_else(|p| p.into_inner()).1.clear();
    Ok(())
}

/// The sign-in the browser used and the pages it saw become part of the target: the next check starts from there.
pub fn keep(e: &Engine) -> Result<Value> {
    static SECRET: OnceLock<Regex> = OnceLock::new();
    let secret = SECRET.get_or_init(|| Regex::new(r"(?i)(?:^|&)[^=&]*(?:token|sess|sid|key|pass|pwd|code|auth|secret|sign)[^=&]*=").unwrap());
    let r = the(e)?;
    let (sign, seeds) = {
        let l = r.list.lock().unwrap_or_else(|p| p.into_inner());
        let last = |name: &str| l.1.iter().rev().filter(|x| !x.again).find_map(|x| header(&x.asked, name).map(String::from));
        let sign: Heads = ["Cookie", "Authorization"].iter().filter_map(|n| Some((n.to_string(), last(n)?))).collect();
        let mut seeds = BTreeSet::new();
        for x in l.1.iter().filter(|x| !x.again && x.method == "GET" && (200..400).contains(&x.status)) {
            let k = kind(&x.heads);
            if !k.contains("html") && !k.contains("json") { continue }
            // An address with a secret in it must not get into the project's file.
            let (path, query) = x.path.split_once('?').unwrap_or((&x.path, ""));
            seeds.insert(if query.is_empty() || secret.is_match(query) { path.to_string() } else { x.path.clone() });
        }
        (sign, seeds.into_iter().take(300).collect::<Vec<_>>())
    };
    let s = e.store();
    let mut t = s.target(r.target)?;
    if !t.options.is_object() { t.options = json!({}) }
    let old = project::secret(e, &s, &t).unwrap_or_default();
    let known: BTreeSet<String> = t.text("seeds").lines().map(String::from).chain(seeds).collect();
    let pages = known.len().min(300);
    if pages > 0 { t.options["seeds"] = json!(known.into_iter().take(300).collect::<Vec<_>>().join("\n")) }
    if !sign.is_empty() { t.options["ownHeaders"] = json!(true) }
    s.save_target(&t)?;
    if !sign.is_empty() {
        // Headers of other names, which the user wrote, stay.
        let others = old.lines().filter(|l| !l.split(':').next().is_some_and(|k| sign.iter().any(|x| x.0.eq_ignore_ascii_case(k.trim()))));
        project::set_secret(e, &s, &t, &others.map(String::from).chain(sign.iter().map(|(k, v)| format!("{k}: {v}"))).collect::<Vec<_>>().join("\n"))?;
    } else if !old.is_empty() { project::set_secret(e, &s, &t, &old)? }
    Ok(json!({ "signedIn": !sign.is_empty(), "pages": pages }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;
    use crate::http::Page;

    /// A site that wants a sign-in and names itself by its full address.
    fn site() -> String {
        let s = Server::http(("127.0.0.1", 0)).unwrap();
        let me = format!("http://127.0.0.1:{}", s.server_addr().to_ip().unwrap().port());
        let out = me.clone();
        std::thread::spawn(move || for mut r in s.incoming_requests() {
            let head = |n: &'static str| r.headers().iter().find(|h| h.field.equiv(n)).map(|h| h.value.to_string()).unwrap_or_default();
            let (signed, origin, host) = (head("Cookie").contains("sid=s3cret"), head("Origin"), head("Host"));
            let mut body = String::new();
            let _ = r.as_reader().read_to_string(&mut body);
            let h = |k: &str, v: &str| Header::from_bytes(k, v).unwrap();
            let html = h("Content-Type", "text/html");
            let a = match r.url().split('?').next().unwrap() {
                "/" => Response::from_string(format!("<a href=\"{me}/me\">me</a> {me}.example \"{}\"", me.replace('/', "\\/"))).with_header(html),
                "/login" => Response::from_string(format!("{origin} {host} {body}")).with_status_code(302).with_header(h("Location", &format!("{me}/me"))).with_header(h("Set-Cookie", "sid=s3cret; Domain=127.0.0.1; Path=/; Secure; HttpOnly; SameSite=None")),
                "/me" if signed => Response::from_string("<h1>Kim</h1><a href=/me/orders>orders</a>").with_header(html),
                "/me/orders" if signed => Response::from_string("<form method=post action=/me/orders><input name=what></form>").with_header(html),
                _ => Response::from_string("sign in").with_status_code(401),
            };
            let _ = r.respond(a);
        });
        out
    }
    /// As a browser asks: to this computer, by the relay's name.
    fn ask(url: &str, host: &str, method: &str, path: &str, more: &[(&str, &str)], body: &str) -> Page {
        let port = url.trim_end_matches('/').rsplit(':').next().unwrap();
        let mut h = vec![("Host", host)];
        h.extend(more);
        crate::http::fetch(&tester(10), method, &format!("http://127.0.0.1:{port}{path}"), &h, body).unwrap()
    }

    #[test]
    fn a_signed_in_visit_serves_the_next_check() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        let me = site();
        let target = |authorized: bool| call(&e, "saveTarget", &json!({ "target": { "name": "Site", "kind": "web", "address": me, "authorized": authorized, "options": { "headers": "X-Own: 1" } } })).unwrap()["id"].as_i64().unwrap();
        // Without the user's word nothing is opened, though the site is on this computer.
        assert_eq!(call(&e, "relayStart", &json!({ "id": target(false) })).unwrap_err().code, "not-authorized");
        let id = target(true);
        let s = call(&e, "relayStart", &json!({ "id": id })).unwrap();
        let url = s["url"].as_str().unwrap().to_string();
        let host = url.trim_start_matches("http://").trim_end_matches('/').to_string();
        // Under another name it says nothing.
        assert_eq!(ask(&url, "127.0.0.1", "GET", "/", &[], "").status, 403);
        let p = ask(&url, &host, "GET", "/", &[], "");
        assert!(p.body.contains(&format!("href=\"{url}me\"")) && p.body.contains(&format!("{me}.example")) && p.body.contains(&url.trim_end_matches('/').replace('/', "\\/")), "{}", p.body);
        let p = ask(&url, &host, "POST", "/login", &[("Origin", url.trim_end_matches('/')), ("Content-Type", "application/x-www-form-urlencoded")], "user=kim&pw=x");
        assert_eq!((p.status, p.header("location")), (302, Some(format!("{url}me").as_str())));
        assert_eq!(p.header("set-cookie"), Some("sid=s3cret; Path=/; HttpOnly"));
        assert!(p.body.starts_with(&format!("{} {}", url.trim_end_matches('/'), me.trim_start_matches("http://"))) || p.body.contains("user=kim"), "{}", p.body);
        assert!(ask(&url, &host, "GET", "/me?token=abc", &[("Cookie", "sid=s3cret")], "").body.contains("Kim"));
        let list = call(&e, "relayState", &json!({})).unwrap();
        assert_eq!((list["list"].as_array().unwrap().len(), list["signedIn"].as_bool()), (3, Some(true)));
        // Changed and sent once more: without the cookie it is refused; elsewhere it cannot go.
        let n = call(&e, "relaySend", &json!({ "method": "get", "path": "/me", "headers": "Accept: text/html" })).unwrap();
        assert_eq!(n["status"], 401);
        for path in ["https://elsewhere.example/", "me", "/a b"] { assert_eq!(call(&e, "relaySend", &json!({ "path": path })).unwrap_err().code, "relay-path") }
        assert_eq!(call(&e, "relaySend", &json!({ "path": "//elsewhere.example/x" })).unwrap()["status"], 401);

        let k = call(&e, "relayKeep", &json!({})).unwrap();
        assert_eq!(k, json!({ "signedIn": true, "pages": 2 }));
        let t = e.store().target(id).unwrap();
        assert_eq!(t.text("seeds"), "/\n/me");
        assert_eq!(project::secret(&e, &e.store(), &t).unwrap(), "X-Own: 1\nCookie: sid=s3cret");
        assert!(!e.store().target(id).unwrap().options.to_string().contains("s3cret"));
        call(&e, "relayStop", &json!({})).unwrap();
        assert_eq!(call(&e, "relayState", &json!({})).unwrap()["on"], false);
        // The check now reaches the page that no public page links to.
        let scan = crate::scan::run_now(&e, t).unwrap();
        let pages: Vec<String> = e.store().assets(scan).unwrap().into_iter().filter(|a| a.kind == "page").map(|a| a.name).collect();
        assert!(pages.contains(&"/me/orders".to_string()), "{pages:?}");
    }
    #[test]
    fn addresses_are_changed_whole_only() {
        assert_eq!(swap("https://a.com/x https://a.com.au https://a.com:81 https://a.com. HTTPS://A.com", "https://a.com", "Q"), "Q/x https://a.com.au https://a.com:81 Q. Q");
        assert_eq!(cookie("__Host-a=1; Path=/; Secure; SameSite=None"), "__Host-a=1; Path=/; Secure; SameSite=None");
    }
}
