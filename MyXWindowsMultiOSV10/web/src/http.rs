//! The HTTP side: the page's files, signing in, and the change to a WebSocket.
use crate::stage::Stage;
use crate::ws;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Result, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_HEAD: usize = 16 << 10;
/// Connections at the same time; a page needs a handful.
const MAX_OPEN: usize = 200;

/// What the server behind the page does.
pub trait Door: Send + Sync {
    fn call(&self, command: &str, args: serde_json::Value) -> std::result::Result<serde_json::Value, String>;
    /// A file of the page ("index.html", "src/app.js").
    fn asset(&self, path: &str) -> Option<Vec<u8>>;
}

/// Who may come in: whoever knows the password, or brings the key made for this run.
pub struct Lock {
    /// "salt$hash" as `hash` makes it; without one only the key counts.
    pub password: Option<String>,
    pub key: String,
}

pub fn random() -> String {
    let mut b = [0u8; 24];
    getrandom::fill(&mut b).expect("the system's random numbers");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

const ROUNDS: std::num::NonZeroU32 = std::num::NonZeroU32::new(300_000).unwrap();

/// A password as it is kept: never itself.
pub fn hash(password: &str) -> String {
    let salt = random();
    let mut out = [0u8; 32];
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, ROUNDS, salt.as_bytes(), password.as_bytes(), &mut out);
    format!("{salt}${}", ws::base64(&out))
}

fn matches(kept: &str, password: &str) -> bool {
    let Some((salt, h)) = kept.split_once('$') else { return false };
    let Some(h) = ws::unbase64(h) else { return false };
    ring::pbkdf2::verify(ring::pbkdf2::PBKDF2_HMAC_SHA256, ROUNDS, salt.as_bytes(), password.as_bytes(), &h).is_ok()
}

/// As long for a wrong key as for the right one.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

pub struct Web {
    pub stage: Arc<Stage>,
    door: Arc<dyn Door>,
    lock: Lock,
    sessions: Mutex<Vec<String>>,
    /// Wrong passwords by address: how many, and the last one.
    wrong: Mutex<HashMap<IpAddr, (u32, Instant)>>,
    stop: Arc<AtomicBool>,
    open: AtomicUsize,
    pub at: SocketAddr,
}

struct Request {
    method: String,
    path: String,
    query: String,
    head: HashMap<String, String>,
    body: Vec<u8>,
}

impl Request {
    fn read(r: &mut BufReader<TcpStream>) -> Option<Request> {
        let mut line = |left: &mut usize| -> Option<String> {
            let mut b = vec![];
            r.by_ref().take(*left as u64).read_until(b'\n', &mut b).ok()?;
            *left -= b.len();
            (b.last() == Some(&b'\n')).then(|| String::from_utf8_lossy(&b).trim_end().to_string())
        };
        let mut left = MAX_HEAD;
        let first = line(&mut left)?;
        let mut parts = first.split(' ');
        let (method, target) = (parts.next()?.to_string(), parts.next()?.to_string());
        let mut head = HashMap::new();
        loop {
            let l = line(&mut left)?;
            if l.is_empty() {
                break;
            }
            let (k, v) = l.split_once(':')?;
            head.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
        let len = head.get("content-length").map_or(Some(0), |v| v.parse::<usize>().ok()).filter(|n| *n <= 4096)?;
        let mut body = vec![0; len];
        r.read_exact(&mut body).ok()?;
        let (path, query) = target.split_once('?').unwrap_or((&target, ""));
        Some(Request { method, path: path.into(), query: query.into(), head, body })
    }
    fn get(&self, k: &str) -> &str {
        self.head.get(k).map_or("", String::as_str)
    }
    /// The session; browsers keep one cookie jar for all ports of a computer, hence the number.
    fn cookie(&self, port: u16) -> Option<&str> {
        let name = format!("myx-{port}");
        self.get("cookie").split(';').filter_map(|c| c.trim().split_once('=')).find(|c| c.0 == name).map(|c| c.1)
    }
}

/// The value of one field of "a=1&b=2".
pub fn field(form: &str, name: &str) -> Option<String> {
    let v = form.split('&').filter_map(|p| p.split_once('=')).find(|p| p.0 == name)?.1.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < v.len() {
        out.push(match v[i] {
            b'+' => b' ',
            b'%' => {
                let h = std::str::from_utf8(v.get(i + 1..i + 3)?).ok()?;
                i += 2;
                u8::from_str_radix(h, 16).ok()?
            }
            c => c,
        });
        i += 1;
    }
    String::from_utf8(out).ok()
}

fn kind(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "md" | "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn answer(w: &mut impl Write, status: &str, more: &str, typ: &str, body: &[u8], only_head: bool) -> Result<()> {
    write!(
        w,
        "HTTP/1.1 {status}\r\nContent-Type: {typ}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'\r\n{more}Connection: keep-alive\r\n\r\n",
        body.len()
    )?;
    if !only_head {
        w.write_all(body)?;
    }
    w.flush()
}

impl Web {
    /// Opens the port. Only this computer reaches it unless `everyone`.
    pub fn start(stage: Arc<Stage>, door: Arc<dyn Door>, lock: Lock, port: u16, everyone: bool) -> Result<Arc<Web>> {
        let l = TcpListener::bind((if everyone { "0.0.0.0" } else { "127.0.0.1" }, port))?;
        let web = Arc::new(Web { stage, door, lock, sessions: Default::default(), wrong: Default::default(), stop: Default::default(), open: AtomicUsize::new(0), at: l.local_addr()? });
        let me = web.clone();
        std::thread::Builder::new().name("web".into()).spawn(move || {
            for c in l.incoming() {
                if me.stop.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(c) = c else { continue };
                if me.open.load(Ordering::Relaxed) >= MAX_OPEN {
                    continue;
                }
                me.open.fetch_add(1, Ordering::Relaxed);
                let one = me.clone();
                std::thread::spawn(move || {
                    let _ = one.serve(c);
                    one.open.fetch_sub(1, Ordering::Relaxed);
                });
            }
        })?;
        Ok(web)
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        self.stage.close_viewers();
        // Wakes the listener.
        let _ = TcpStream::connect_timeout(&SocketAddr::new(std::net::Ipv4Addr::LOCALHOST.into(), self.at.port()), Duration::from_secs(1));
    }

    /// The address that lets the one who started this in without a password.
    pub fn address(&self) -> String {
        format!("http://127.0.0.1:{}/?key={}", self.at.port(), self.lock.key)
    }

    fn known(&self, r: &Request) -> bool {
        r.cookie(self.at.port()).is_some_and(|c| self.sessions.lock().unwrap().iter().any(|s| same(s, c)))
    }

    /// Other pages in the same browser must not talk to this one: the name asked for is an address or this
    /// computer (no name of a stranger that points here), and a request of a page comes from this page.
    fn own(&self, r: &Request, from: IpAddr) -> bool {
        let host = r.get("host");
        let name = host.rsplit_once(':').map_or(host, |h| h.0).trim_matches(['[', ']']);
        let fine = name.parse::<IpAddr>().is_ok() || name.eq_ignore_ascii_case("localhost") || !from.is_loopback();
        let origin = r.get("origin");
        fine && (origin.is_empty() || origin.split_once("://").is_some_and(|o| o.1.eq_ignore_ascii_case(host)))
    }

    fn new_session(&self) -> String {
        let s = random();
        let mut all = self.sessions.lock().unwrap();
        all.push(s.clone());
        if all.len() > 100 {
            all.remove(0);
        }
        format!("Set-Cookie: myx-{}={s}; Path=/; HttpOnly; SameSite=Strict\r\n", self.at.port())
    }

    fn serve(&self, c: TcpStream) -> Result<()> {
        c.set_nodelay(true)?;
        c.set_read_timeout(Some(Duration::from_secs(60)))?;
        let from = c.peer_addr()?.ip();
        let mut out = c.try_clone()?;
        let mut r = BufReader::new(c);
        while let Some(q) = Request::read(&mut r) {
            if self.stop.load(Ordering::Relaxed) {
                break;
            }
            let head = q.method == "HEAD";
            if !self.own(&q, from) {
                answer(&mut out, "403 Forbidden", "", "text/plain", b"This address is not served here.", head)?;
                break;
            }
            if q.method == "POST" && q.path == "/login" {
                self.login(&q, from, &mut out)?;
                continue;
            }
            if q.method != "GET" && !head {
                answer(&mut out, "405 Method Not Allowed", "", "text/plain", b"", false)?;
                break;
            }
            // The key in the address is changed for a session; it does not stay in the address bar.
            if let Some(k) = field(&q.query, "key") {
                if same(&k, &self.lock.key) {
                    let rest: Vec<&str> = q.query.split('&').filter(|p| !p.starts_with("key=")).collect();
                    let to = format!("{}{}{}", if q.path == "/" { "./" } else { &q.path }, if rest.is_empty() { "" } else { "?" }, rest.join("&"));
                    let to: String = to.chars().filter(|c| !c.is_control()).collect();
                    answer(&mut out, "302 Found", &format!("{}Location: {to}\r\n", if self.known(&q) { String::new() } else { self.new_session() }), "text/plain", b"", head)?;
                    continue;
                }
            }
            if !self.known(&q) {
                // The sign-in page needs its own picture and style, nothing else is told.
                let (status, name) = match q.path.as_str() {
                    "/" | "/index.html" => ("200 OK", "login.html"),
                    "/src/login.js" => ("200 OK", "src/login.js"),
                    "/src/login.css" => ("200 OK", "src/login.css"),
                    "/assets/icon-256.png" => ("200 OK", "assets/icon-256.png"),
                    _ => ("401 Unauthorized", ""),
                };
                let body = self.door.asset(name).unwrap_or_default();
                answer(&mut out, status, "", kind(name), &body, head)?;
                continue;
            }
            if q.path == "/ws" && !q.get("sec-websocket-key").is_empty() {
                write!(out, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n", ws::accept(q.get("sec-websocket-key")))?;
                out.set_read_timeout(None)?;
                let only = field(&q.query, "s").and_then(|v| v.parse::<u32>().ok());
                return self.stage.clone().view(r, out, only, from.is_loopback(), &self.door);
            }
            if q.path == "/logout" {
                if let Some(c) = q.cookie(self.at.port()) {
                    self.sessions.lock().unwrap().retain(|s| s != c);
                }
                answer(&mut out, "302 Found", "Location: ./\r\n", "text/plain", b"", head)?;
                continue;
            }
            let path = if q.path == "/" { "index.html" } else { q.path.trim_start_matches('/') };
            match self.door.asset(path).filter(|_| !path.contains("..")) {
                Some(b) => answer(&mut out, "200 OK", "", kind(path), &b, head)?,
                None => answer(&mut out, "404 Not Found", "", "text/plain", b"", head)?,
            }
        }
        Ok(())
    }

    /// After a few wrong passwords an address has to wait longer and longer.
    fn login(&self, q: &Request, from: IpAddr, out: &mut impl Write) -> Result<()> {
        let wait = self.wrong.lock().unwrap().get(&from).map_or(Duration::ZERO, |(n, t)| Duration::from_secs(if *n < 5 { 0 } else { 2u64 << (*n - 5).min(8) }).saturating_sub(t.elapsed()));
        if !wait.is_zero() {
            return answer(out, "429 Too Many Requests", "", "application/json", format!("{{\"wait\":{}}}", wait.as_secs() + 1).as_bytes(), false);
        }
        let given = field(&String::from_utf8_lossy(&q.body), "password").unwrap_or_default();
        let ok = !given.is_empty() && self.lock.password.as_ref().is_some_and(|p| matches(p, &given));
        if ok {
            self.wrong.lock().unwrap().remove(&from);
            return answer(out, "200 OK", &self.new_session(), "application/json", b"{}", false);
        }
        {
            let mut w = self.wrong.lock().unwrap();
            let e = w.entry(from).or_insert((0, Instant::now()));
            *e = (e.0 + 1, Instant::now());
        }
        answer(out, "401 Unauthorized", "", "application/json", b"{\"wrong\":true}", false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_and_fields() {
        let kept = hash("가나다 1");
        assert!(!kept.contains("가나다") && matches(&kept, "가나다 1") && !matches(&kept, "가나다 2"));
        assert_eq!(field("a=1&password=a%2Bb+c%EA%B0%80", "password").as_deref(), Some("a+b c가"));
        assert_eq!(field("password=%2", "password"), None);
    }
}
